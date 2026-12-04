import type { Express } from 'express';
import { requireAccount } from './auth.js';
import { audit } from './academy-data.js';
import { type Database, type WritableDatabase, makeId, now, transaction } from './database.js';
import { badRequest, conflict, field, notFound, route } from './http.js';
import { courseById, courseDetails } from './records.js';
import { videoSourceKey } from './video.js';

async function moduleInCourse(db: Database, courseId: string, moduleId: string) {
  const module = await db.prepare('SELECT id,title FROM modules WHERE id=? AND course_id=?').get(moduleId, courseId);
  if (!module) throw notFound('This course module is unavailable.');
  return module;
}

async function moduleUsage(db: Database, moduleId: string) {
  const count = async (sql: string, ...args: (string | number)[]) => Number((await db.prepare(sql).get(...args))?.n || 0);
  const lessonIds = (await db.prepare('SELECT id FROM lessons WHERE module_id=? ORDER BY position,id').all(moduleId)).map(row => String(row.id));
  return {
    lessons: lessonIds.length,
    lessonIds,
    assignments: await count('SELECT COUNT(*) AS n FROM learning_tasks WHERE module_id=?', moduleId),
    uploads: await count("SELECT COUNT(*) AS n FROM video_uploads WHERE module_id=? AND lesson_id='' AND expires_at>?", moduleId, Date.now())
      + await count("SELECT COUNT(*) AS n FROM drive_uploads WHERE module_id=? AND kind='video' AND attached_id='' AND (expires_at>? OR created_at>?)", moduleId, Date.now(), new Date(Date.now() - 86400000).toISOString()),
  };
}

function ids(value: unknown, kind: 'module' | 'video' = 'module'): string[] {
  if (!Array.isArray(value) || value.length > 2000 || value.some(id => typeof id !== 'string' || !id || id.length > 80) || new Set(value).size !== value.length) {
    throw badRequest(kind === 'video' ? 'Confirm the current list of videos before deleting this module.' : 'Include every module once in the new order.');
  }
  return value;
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

async function removeLessons(db: Database, lessonIds: string[]) {
  // Only remove this course entry and its dependent playback records. Original
  // OneDrive/Blob/local files may be shared by other entries and must stay intact.
  for (let start = 0; start < lessonIds.length; start += 200) {
    const batch = lessonIds.slice(start, start + 200), placeholders = batch.map(() => '?').join(',');
    for (const table of ['lesson_watch_sessions', 'lesson_watch_totals', 'lesson_media_durations', 'lesson_releases']) {
      await db.prepare(`DELETE FROM ${table} WHERE lesson_id IN (${placeholders})`).run(...batch);
    }
    await db.prepare(`DELETE FROM video_uploads WHERE lesson_id IN (${placeholders})`).run(...batch);
    await db.prepare(`DELETE FROM drive_uploads WHERE kind='video' AND attached_id IN (${placeholders})`).run(...batch);
    // Foreign keys cascade only the selected lessons' owners, resume and completion rows.
    await db.prepare(`DELETE FROM lessons WHERE id IN (${placeholders})`).run(...batch);
  }
}

export function mountCourseContent(app: Express, db: WritableDatabase) {
  app.post('/api/admin/courses/:courseId/duplicate', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const customTitle = field(req.body?.title, 'course title', 160, false);
    const newCourseId = await transaction(db, async tx => {
      const source = await tx.prepare('SELECT * FROM courses WHERE id=?').get(req.params.courseId);
      if (!source) throw notFound('This course is unavailable.');
      const stamp = now();
      const targetId = makeId();
      const title = customTitle || `${String(source.title)} (Copy)`.slice(0, 160);
      await tx.prepare('INSERT INTO courses VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)')
        .run(targetId, title, String(source.description), String(source.category), String(source.instructor), String(source.schedule), Number(source.fee), stamp);

      const cover = await tx.prepare('SELECT cover_image FROM course_covers WHERE course_id=?').get(source.id);
      if (cover?.cover_image) {
        await tx.prepare('INSERT INTO course_covers VALUES (?, ?, ?)').run(targetId, String(cover.cover_image), stamp);
      }

      const page = await tx.prepare('SELECT * FROM course_pages WHERE course_id=?').get(source.id);
      if (page) {
        await tx.prepare('INSERT INTO course_pages VALUES (?, ?, ?, ?, ?, ?)')
          .run(targetId, String(page.level), String(page.duration), String(page.audience), String(page.outcomes), String(page.requirements));
      }

      const moduleMap = new Map<string, string>();
      const lessonMap = new Map<string, string>();
      const modules = await tx.prepare('SELECT * FROM modules WHERE course_id=? ORDER BY position, id').all(source.id);
      for (const mod of modules) {
        const oldModId = String(mod.id), newModId = makeId();
        moduleMap.set(oldModId, newModId);
        await tx.prepare('INSERT INTO modules VALUES (?, ?, ?, ?)').run(newModId, targetId, String(mod.title), Number(mod.position));

        const detail = await tx.prepare('SELECT * FROM module_details WHERE module_id=?').get(oldModId);
        if (detail) {
          await tx.prepare('INSERT INTO module_details VALUES (?, ?, ?)').run(newModId, String(detail.summary), String(detail.objectives));
        }

        const modRelease = await tx.prepare("SELECT * FROM module_releases WHERE module_id=? AND batch_id='' AND mode IN ('open','at','manual')").get(oldModId);
        if (modRelease) {
          await tx.prepare('INSERT INTO module_releases VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(newModId, '', String(modRelease.mode), String(modRelease.release_at), '', Number(modRelease.released), makeId());
        }

        const lessons = await tx.prepare('SELECT * FROM lessons WHERE module_id=? ORDER BY position, id').all(oldModId);
        for (const lesson of lessons) {
          const oldLessonId = String(lesson.id), newLessonId = makeId();
          lessonMap.set(oldLessonId, newLessonId);
          await tx.prepare('INSERT INTO lessons VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(newLessonId, newModId, String(lesson.title), String(lesson.duration), String(lesson.description), String(lesson.source_url), String(lesson.file_name), String(lesson.content_type), Number(lesson.position));

          const owner = await tx.prepare('SELECT admin_id FROM lesson_video_owners WHERE lesson_id=?').get(oldLessonId);
          if (owner) {
            await tx.prepare('INSERT INTO lesson_video_owners VALUES (?, ?)').run(newLessonId, String(owner.admin_id));
          }

          const durationRow = await tx.prepare('SELECT media_key, duration FROM lesson_media_durations WHERE lesson_id=?').get(oldLessonId);
          if (durationRow) {
            await tx.prepare('INSERT INTO lesson_media_durations VALUES (?, ?, ?)').run(newLessonId, String(durationRow.media_key), Number(durationRow.duration));
          }

          const lessonRelease = await tx.prepare("SELECT * FROM lesson_releases WHERE lesson_id=? AND batch_id='' AND mode IN ('open','at','manual')").get(oldLessonId);
          if (lessonRelease) {
            await tx.prepare('INSERT INTO lesson_releases VALUES (?, ?, ?, ?, ?, ?, ?)')
              .run(newLessonId, '', String(lessonRelease.mode), String(lessonRelease.release_at), '', Number(lessonRelease.released), makeId());
          }
        }
      }

      const links = await tx.prepare("SELECT * FROM course_links WHERE course_id=? AND kind='resource'").all(source.id);
      for (const link of links) {
        await tx.prepare('INSERT INTO course_links VALUES (?, ?, ?, ?, ?, ?)')
          .run(makeId(), targetId, String(link.kind), String(link.title), String(link.url), String(link.starts_at));
      }

      const fileMap = new Map<string, string>();
      const resourceMap = new Map<string, string>();
      const resources = await tx.prepare('SELECT * FROM learning_resources WHERE course_id=? ORDER BY created_at').all(source.id);
      for (const resource of resources) {
        let nextFileId: string | null = null;
        if (resource.file_id) {
          const oldFileId = String(resource.file_id);
          if (fileMap.has(oldFileId)) {
            nextFileId = fileMap.get(oldFileId)!;
          } else {
            const fileRow = await tx.prepare('SELECT * FROM academy_files WHERE id=?').get(oldFileId);
            if (fileRow) {
              const newFileId = makeId();
              fileMap.set(oldFileId, newFileId);
              nextFileId = newFileId;
              await tx.prepare('INSERT INTO academy_files VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .run(newFileId, String(fileRow.admin_id), String(fileRow.kind), targetId, String(fileRow.drive_id), String(fileRow.parent_id), String(fileRow.item_id), String(fileRow.filename), String(fileRow.original_name), Number(fileRow.size), String(fileRow.content_type), String(fileRow.upload_url), Number(fileRow.expires_at), String(fileRow.completed_at), stamp);
            }
          }
        }
        const newResId = makeId();
        resourceMap.set(String(resource.id), newResId);
        const mappedModuleId = resource.module_id ? (moduleMap.get(String(resource.module_id)) ?? null) : null;
        const mappedLessonId = resource.lesson_id ? (lessonMap.get(String(resource.lesson_id)) ?? null) : null;
        await tx.prepare('INSERT INTO learning_resources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(newResId, targetId, String(resource.scope), mappedModuleId, mappedLessonId, String(resource.title), String(resource.description), String(resource.kind), nextFileId, String(resource.url), Number(resource.published), makeId(), stamp, stamp);
      }

      const tasks = await tx.prepare('SELECT * FROM learning_tasks WHERE course_id=? ORDER BY created_at').all(source.id);
      for (const task of tasks) {
        const newTaskId = makeId();
        const mappedModuleId = task.module_id ? (moduleMap.get(String(task.module_id)) || '') : '';
        await tx.prepare('INSERT INTO learning_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(newTaskId, targetId, mappedModuleId, String(task.title), String(task.brief), String(task.deliverables), Number(task.published), stamp);
        const taskLinks = await tx.prepare('SELECT resource_id FROM task_resources WHERE task_id=?').all(task.id);
        for (const link of taskLinks) {
          const mappedResId = resourceMap.get(String(link.resource_id));
          if (mappedResId) await tx.prepare('INSERT INTO task_resources VALUES (?, ?)').run(newTaskId, mappedResId);
        }
      }

      const quizzes = await tx.prepare('SELECT * FROM learning_quizzes WHERE course_id=? ORDER BY created_at').all(source.id);
      for (const quiz of quizzes) {
        const oldResIds = JSON.parse(String(quiz.resource_ids || '[]')) as string[];
        const mappedResIds = oldResIds.map(id => resourceMap.get(id)).filter((id): id is string => Boolean(id));
        const mappedModuleId = quiz.module_id ? (moduleMap.get(String(quiz.module_id)) ?? null) : null;
        const mappedLessonId = quiz.lesson_id ? (lessonMap.get(String(quiz.lesson_id)) ?? null) : null;
        await tx.prepare('INSERT INTO learning_quizzes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(makeId(), targetId, mappedModuleId, mappedLessonId, String(quiz.scope), String(quiz.title), String(quiz.instructions), String(quiz.mode), String(quiz.questions), JSON.stringify(mappedResIds), Number(quiz.passing_score), Number(quiz.max_attempts), Number(quiz.time_limit), Number(quiz.review_released), Number(quiz.published), makeId(), stamp, stamp);
      }

      const assessment = await tx.prepare('SELECT * FROM assessments WHERE course_id=?').get(source.id);
      if (assessment) {
        await tx.prepare('INSERT INTO assessments VALUES (?, ?, ?)').run(targetId, String(assessment.questions), Number(assessment.passing_score));
      }

      const certTemplate = await tx.prepare('SELECT * FROM certificate_templates WHERE course_id=?').get(source.id);
      if (certTemplate) {
        await tx.prepare('INSERT INTO certificate_templates VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(targetId, String(certTemplate.title), String(certTemplate.issuer), String(certTemplate.signer), String(certTemplate.signer_role), String(certTemplate.design), String(certTemplate.primary_color), String(certTemplate.accent_color));
      }

      const certAssets = await tx.prepare('SELECT * FROM certificate_design_assets WHERE course_id=?').get(source.id);
      if (certAssets) {
        await tx.prepare('INSERT INTO certificate_design_assets VALUES (?, ?, ?, ?, ?, ?)')
          .run(targetId, String(certAssets.logo_image), String(certAssets.signature_image), String(certAssets.detail_text), String(certAssets.duration_label), makeId());
      }

      const certSecond = await tx.prepare('SELECT * FROM certificate_signature_details WHERE course_id=?').get(source.id);
      if (certSecond) {
        await tx.prepare('INSERT INTO certificate_signature_details VALUES (?, ?, ?, ?, ?)')
          .run(targetId, String(certSecond.second_signer), String(certSecond.second_role), String(certSecond.second_signature_image), makeId());
      }

      await audit(tx, admin.id, 'Course duplicated', targetId, `Copied from ${String(source.title)} (${moduleMap.size} modules, ${lessonMap.size} videos)`);
      return targetId;
    });
    res.status(201).json({ course: await courseDetails(db, await courseById(db, newCourseId), true) });
  }));

  const base = '/api/admin/courses/:courseId/modules';
  app.put(`${base}/order`, route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin'), order = ids(req.body?.moduleIds), expected = ids(req.body?.expectedIds);
    await transaction(db, async tx => {
      if (!await tx.prepare('SELECT 1 FROM courses WHERE id=?').get(req.params.courseId)) throw notFound('This course is unavailable.');
      const current = (await tx.prepare('SELECT id FROM modules WHERE course_id=? ORDER BY position,id').all(req.params.courseId)).map(row => String(row.id));
      if (!same([...current].sort(), [...order].sort())) throw conflict('The module list changed. Refresh the course before reordering.');
      if (same(current, order)) return;
      if (!same(current, expected)) throw conflict('Another edit changed the module order. Refresh the course and try again.');
      for (const [index, id] of order.entries()) await tx.prepare('UPDATE modules SET position=? WHERE id=? AND course_id=?').run(index + 1, id, req.params.courseId);
      await audit(tx, admin.id, 'Module order changed', req.params.courseId, `${order.length} modules`);
    });
    res.json({ moduleIds: order });
  }));

  app.patch(`${base}/:moduleId`, route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin'), title = field(req.body?.title, 'module title');
    await transaction(db, async tx => {
      const module = await moduleInCourse(tx, req.params.courseId, req.params.moduleId);
      if (req.body?.expectedTitle !== module.title) throw conflict('This module was edited elsewhere. Refresh the course before saving.');
      await tx.prepare('UPDATE modules SET title=? WHERE id=?').run(title, module.id);
      await audit(tx, admin.id, 'Module title updated', String(module.id), title);
    });
    res.json({ id: req.params.moduleId, title });
  }));

  app.get(`${base}/:moduleId/usage`, route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    const module = await moduleInCourse(db, req.params.courseId, req.params.moduleId);
    res.json({ title: module.title, ...await moduleUsage(db, req.params.moduleId) });
  }));

  app.delete(`${base}/:moduleId`, route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    if (req.body?.confirm !== true) throw badRequest('Confirm deletion of this module.');
    await transaction(db, async tx => {
      const module = await moduleInCourse(tx, req.params.courseId, req.params.moduleId);
      if (req.body?.expectedTitle !== module.title) throw conflict('This module was edited elsewhere. Refresh before deleting it.');
      const usage = await moduleUsage(tx, req.params.moduleId);
      if (usage.lessons && req.body?.includeVideos !== true) throw conflict('Confirm removal of this module and all of its videos.');
      if (usage.lessons || req.body?.expectedLessonIds !== undefined) {
        const expectedLessons = ids(req.body?.expectedLessonIds, 'video');
        if (!same([...usage.lessonIds].sort(), [...expectedLessons].sort())) throw conflict('The videos in this module changed. Reopen the confirmation before deleting it.');
      }
      if (usage.assignments && req.body?.keepAssignments !== true) throw conflict('Confirm keeping the module assignments as course assignments before deleting this module.');
      if (usage.uploads) throw conflict('This module has an unfinished upload. Finish it or wait for its upload session to expire before deleting the module.');
      await removeLessons(tx, usage.lessonIds);
      // Preserve assignment identities, submissions and reviews when their module is removed.
      await tx.prepare("UPDATE learning_tasks SET module_id='' WHERE module_id=? AND course_id=?").run(module.id, req.params.courseId);
      await tx.prepare('DELETE FROM module_releases WHERE module_id=?').run(module.id);
      await tx.prepare('DELETE FROM modules WHERE id=?').run(module.id);
      await audit(tx, admin.id, 'Module deleted', String(module.id), `${module.title} · ${usage.lessons} videos removed · ${usage.assignments} assignments kept`);
    });
    res.status(204).end();
  }));

  app.delete('/api/admin/courses/:courseId/lessons/:lessonId', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    if (req.body?.confirm !== true) throw badRequest('Confirm removal of this video.');
    await transaction(db, async tx => {
      const lesson = await tx.prepare('SELECT l.* FROM lessons l JOIN modules m ON m.id=l.module_id WHERE l.id=? AND m.course_id=?').get(req.params.lessonId, req.params.courseId);
      if (!lesson) throw notFound('This course video is unavailable.');
      if (req.body?.expectedModuleId !== lesson.module_id || req.body?.expectedTitle !== lesson.title || req.body?.expectedMediaKey !== videoSourceKey(String(lesson.source_url), String(lesson.file_name))) {
        throw conflict('This video was changed or moved. Reopen the confirmation before removing it.');
      }
      await removeLessons(tx, [String(lesson.id)]);
      await audit(tx, admin.id, 'Video removed from course', String(lesson.id), String(lesson.title));
    });
    res.status(204).end();
  }));

  app.patch('/api/admin/courses/:courseId/lessons/:lessonId/module', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin'), destination = field(req.body?.moduleId, 'destination module', 80);
    const expected = field(req.body?.expectedModuleId, 'current module', 80);
    await transaction(db, async tx => {
      await moduleInCourse(tx, req.params.courseId, destination);
      const lesson = await tx.prepare('SELECT l.id,l.module_id FROM lessons l JOIN modules m ON m.id=l.module_id WHERE l.id=? AND m.course_id=?').get(req.params.lessonId, req.params.courseId);
      if (!lesson) throw notFound('This course video is unavailable.');
      if (lesson.module_id === destination) return;
      if (lesson.module_id !== expected) throw conflict('This video was already moved. Refresh the course before moving it again.');
      const position = Number((await tx.prepare('SELECT COALESCE(MAX(position),0)+1 AS n FROM lessons WHERE module_id=?').get(destination))!.n);
      // Keep the lesson identity, media, owners, completions and watch records. Only its place in the course changes.
      await tx.prepare('UPDATE lessons SET module_id=?,position=? WHERE id=?').run(destination, position, lesson.id);
      await tx.prepare('UPDATE video_uploads SET module_id=? WHERE lesson_id=?').run(destination, lesson.id);
      await tx.prepare("UPDATE drive_uploads SET module_id=? WHERE kind='video' AND attached_id=?").run(destination, lesson.id);
      await audit(tx, admin.id, 'Video moved to module', String(lesson.id), `${expected} → ${destination}`);
    });
    res.json({ id: req.params.lessonId, moduleId: destination });
  }));
}

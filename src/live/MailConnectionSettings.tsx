import {useState} from 'react';
import {Mail, ShieldCheck} from 'lucide-react';
import {messageFrom, send} from './api';
import {Button,DialogForm,Input,Panel,PasswordInput,Status,FormError,useApiResource,value} from './ui';

type MailConnection={provider:'titan'|'microsoft'|'gmail';revision:string;encryptionReady:boolean;
  smtp:{email:string;connectedAt:string;passwordSaved:boolean}|null;
  gmail:{email:string;connectedAt:string;passwordSaved:boolean}|null;
  microsoft:{email:string;name:string}|null;
  companySender:{id:string;email:string;provider:'titan'|'microsoft'|'gmail'}|null};

type TwoFaSettings={requireAdmin2fa:boolean;requireStudent2fa:boolean;mailConnected:boolean};

export function MailConnectionSettings({onSaved}:{onSaved?:()=>Promise<unknown>}) {
  const resource=useApiResource<MailConnection>('/admin/integrations/mail'),data=resource.data;
  const twoFa=useApiResource<TwoFaSettings>('/admin/security/2fa');
  const [dialog,setDialog]=useState<'titan'|'gmail'|'microsoft'|'disconnect-titan'|'disconnect-gmail'>(),[notice,setNotice]=useState(''),[tfaError,setTfaError]=useState(''),[tfaBusy,setTfaBusy]=useState(false);
  async function saved(message:string){setDialog(undefined);setNotice(message);await Promise.all([resource.refresh(),twoFa.refresh()]);await onSaved?.();}
  const providerLabel=(p:'titan'|'microsoft'|'gmail')=>p==='gmail'?'Google Gmail SMTP':p==='titan'?'Titan SMTP':'Microsoft 365';

  async function saveTwoFa(nextAdmin:boolean,nextStudent:boolean){
    setTfaBusy(true);setTfaError('');setNotice('');
    try{
      await send('/admin/security/2fa',{requireAdmin2fa:nextAdmin,requireStudent2fa:nextStudent},'PUT');
      await twoFa.refresh();
      setNotice('2-Factor Email OTP policy updated.');
    }catch(e){setTfaError(messageFrom(e));}finally{setTfaBusy(false);}
  }

  const twoFaBadge=(s:TwoFaSettings)=>s.requireAdmin2fa&&s.requireStudent2fa?'Admin & Students required':
    s.requireAdmin2fa?'Admin required':s.requireStudent2fa?'Students required':'Optional';

  return <div className="pbs-live-stack"><Panel title="Company mailing provider" action={<Status value={data?.companySender?'Connected':'Not connected'}/>}>
    <FormError error={resource.error}/>
    <p className="pbs-muted">Connect Google Gmail / Google Workspace, GoDaddy Professional Email / Titan, or Microsoft 365 to send PBS OTP codes, campaigns, job updates, fee reminders, and certificates.</p>
    {data?.companySender&&<p><strong>{data.companySender.email}</strong> · {providerLabel(data.companySender.provider)} · Selected for PBS mail</p>}
    {notice&&<p className="pbs-form-status" role="status">{notice}</p>}
    {data&&<>
      <div className="pbs-inset">
        <h3>Google Gmail / Google Workspace Mail</h3>
        <p className="pbs-muted">{data.gmail?`Saved Gmail: ${data.gmail.email}`:'Connect your Gmail or Google Workspace account using a 16-character Google App Password.'}</p>
        <p className="pbs-muted pbs-small">smtp.gmail.com · Port 465 · SSL/TLS (Enable 2-Step Verification → Google Account → App Passwords)</p>
        <div className="pbs-actions">
          <Button disabled={!data.encryptionReady} onClick={()=>setDialog('gmail')}><Mail size={16}/>{data.gmail?'Edit Gmail connection':'Connect Gmail'}</Button>
          {data.gmail&&data.companySender?.provider!=='gmail'&&<Button quiet onClick={()=>setDialog('gmail')}>Use Gmail for PBS mail</Button>}
          {data.gmail&&<Button quiet onClick={()=>setDialog('disconnect-gmail')}>Remove Gmail connection</Button>}
        </div>
      </div>

      <div className="pbs-inset">
        <h3>GoDaddy Professional Email / Titan</h3>
        <p className="pbs-muted">{data.smtp?`Saved mailbox: ${data.smtp.email}`:'Connect info@pragmaticbim.com using its Titan mailbox password.'}</p>
        <p className="pbs-muted pbs-small">smtpout.secureserver.net · Port 465 · SSL/TLS</p>
        <div className="pbs-actions">
          <Button quiet disabled={!data.encryptionReady} onClick={()=>setDialog('titan')}><Mail size={16}/>{data.smtp?'Edit Titan connection':'Connect Titan SMTP'}</Button>
          {data.smtp&&<Button quiet onClick={()=>setDialog('disconnect-titan')}>Remove saved Titan connection</Button>}
        </div>
      </div>

      {data.microsoft&&<div className="pbs-inset"><h3>Microsoft 365 mailbox</h3><p className="pbs-muted">{data.microsoft.email}</p><Button quiet onClick={()=>setDialog('microsoft')}>Use this Microsoft mailbox for PBS mail</Button></div>}
      {!data.encryptionReady&&<p className="pbs-form-error">The server integration encryption key (PBS_INTEGRATION_KEY) must be configured before connecting a mailbox.</p>}
    </>}

    {data&&dialog==='gmail'&&<DialogForm title="Connect Google Gmail / Workspace" submit="Verify & use Gmail for PBS mail" onClose={()=>setDialog(undefined)} onSubmit={async form=>{
      await send('/admin/integrations/mail/gmail',{revision:data.revision,email:value(form,'mailboxEmail'),password:String(form.get('mailboxSecret')||''),current:String(form.get('pbsAdminConfirm')||'')},'PUT');
      await saved('Google Gmail verified and selected for PBS mail. No test email was sent.');
    }}>
      <p className="pbs-muted">Enter your Google email and a 16-character Gmail App Password (from myaccount.google.com/apppasswords). PBS encrypts it securely on the server.</p>
      <Input label="Gmail / Google Workspace address" name="mailboxEmail" type="email" required defaultValue={data.gmail?.email||''} autoComplete="off" spellCheck={false} placeholder="academy@gmail.com"/>
      <PasswordInput label={data.gmail?'Gmail App Password (blank keeps saved password for same email)':'16-character Gmail App Password'} name="mailboxSecret" required={!data.gmail} autoComplete="new-password"/>
      <PasswordInput label="Confirm with your current PBS administrator password" name="pbsAdminConfirm" autoComplete="off" required/>
    </DialogForm>}

    {data&&dialog==='titan'&&<DialogForm title="Connect Titan company email" submit="Verify & use Titan for PBS mail" onClose={()=>setDialog(undefined)} onSubmit={async form=>{
      await send('/admin/integrations/mail/titan',{revision:data.revision,email:value(form,'mailboxEmail'),password:String(form.get('mailboxSecret')||''),current:String(form.get('pbsAdminConfirm')||'')},'PUT');
      await saved('Titan sign-in verified and selected for PBS mail. No email was sent.');
    }}><p className="pbs-muted">Enter the password for your GoDaddy Professional Email / Titan mailbox. PBS encrypts it on the server. Your PBS sign-in password stays unchanged.</p>
      <Input label="Company mailbox email" name="mailboxEmail" type="email" required defaultValue={data.smtp?.email||'info@pragmaticbim.com'} autoComplete="off" spellCheck={false}/>
      <PasswordInput label={data.smtp?'Mailbox password (blank keeps the saved value for the same address)':'Titan mailbox password'} name="mailboxSecret" required={!data.smtp} autoComplete="new-password"/>
      <PasswordInput label="Confirm with your current PBS administrator password" name="pbsAdminConfirm" autoComplete="off" required/>
    </DialogForm>}

    {data&&dialog==='microsoft'&&<DialogForm title="Use Microsoft 365 for PBS mail" submit="Select Microsoft mailbox" onClose={()=>setDialog(undefined)} onSubmit={async form=>{
      await send('/admin/integrations/mail/provider',{provider:'microsoft',revision:data.revision,current:String(form.get('pbsAdminConfirm')||'')});await saved('Microsoft 365 selected for PBS mail.');
    }}><p className="pbs-muted">Use {data.microsoft?.email} for PBS emails.</p><PasswordInput label="Current PBS administrator password" name="pbsAdminConfirm" autoComplete="off" required/></DialogForm>}

    {data&&dialog==='disconnect-titan'&&<DialogForm title="Remove saved Titan connection" submit="Remove Titan connection" onClose={()=>setDialog(undefined)} onSubmit={async form=>{
      await send('/admin/integrations/mail/titan',{revision:data.revision,current:String(form.get('pbsAdminConfirm')||'')},'DELETE');await saved('Saved Titan credentials removed.');
    }}><p className="pbs-muted">Remove the encrypted Titan mailbox password from PBS.</p><PasswordInput label="Current PBS administrator password" name="pbsAdminConfirm" autoComplete="off" required/></DialogForm>}

    {data&&dialog==='disconnect-gmail'&&<DialogForm title="Remove saved Gmail connection" submit="Remove Gmail connection" onClose={()=>setDialog(undefined)} onSubmit={async form=>{
      await send('/admin/integrations/mail/gmail',{revision:data.revision,current:String(form.get('pbsAdminConfirm')||'')},'DELETE');await saved('Saved Gmail credentials removed.');
    }}><p className="pbs-muted">Remove the encrypted Gmail App Password from PBS.</p><PasswordInput label="Current PBS administrator password" name="pbsAdminConfirm" autoComplete="off" required/></DialogForm>}
  </Panel>

  {twoFa.data&&<Panel title="2-Factor Authentication (Email OTP)" action={<Status value={twoFaBadge(twoFa.data)}/>}>
    <FormError error={twoFa.error||tfaError}/>
    <p className="pbs-muted">When a company mailbox is connected, both Admin/Staff and Students can sign in with <strong>Email OTP</strong> or optional 2-Factor verification. Check either box below to make Email OTP mandatory after password sign-in.</p>
    <div className="pbs-live-form">
      <label className="pbs-check">
        <input type="checkbox" disabled={tfaBusy||!twoFa.data.mailConnected} checked={twoFa.data.requireAdmin2fa} onChange={e=>void saveTwoFa(e.target.checked,twoFa.data!.requireStudent2fa)}/>
        <span><ShieldCheck size={14} style={{verticalAlign:'-2px',marginRight:4}}/>Require Email OTP (2FA) on password sign-in for Admin, Instructors &amp; Coordinators</span>
      </label>
      <label className="pbs-check">
        <input type="checkbox" disabled={tfaBusy||!twoFa.data.mailConnected} checked={twoFa.data.requireStudent2fa} onChange={e=>void saveTwoFa(twoFa.data!.requireAdmin2fa,e.target.checked)}/>
        <span><ShieldCheck size={14} style={{verticalAlign:'-2px',marginRight:4}}/>Require Email OTP (2FA) on password sign-in for Students</span>
      </label>
      {!twoFa.data.mailConnected&&<p className="pbs-muted pbs-small">Connect a working company mailbox above before requiring mandatory Email OTP 2FA.</p>}
    </div>
  </Panel>}
  </div>;
}

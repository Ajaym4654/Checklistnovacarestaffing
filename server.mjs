import express from 'express';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import path from 'node:path';

const app=express(); const {Pool}=pg;
if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required (Neon PostgreSQL).');
if(!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is required.');
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_URL.includes('localhost')?false:{rejectUnauthorized:false},max:1,connectionTimeoutMillis:10000,idleTimeoutMillis:10000});
app.use(express.json({limit:'8mb'}));
const secret=process.env.SESSION_SECRET;
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
let dbReady;
async function initDatabase(){
 if(!dbReady) dbReady=(async()=>{
  await pool.query(`CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE, email TEXT UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('superadmin','admin','recruiter')), is_protected BOOLEAN NOT NULL DEFAULT FALSE, full_name TEXT, designation TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS designation TEXT;
  CREATE TABLE IF NOT EXISTS skill_checklist_configs (job_id TEXT PRIMARY KEY, job_title TEXT NOT NULL, category TEXT NOT NULL, skills JSONB NOT NULL DEFAULT '[]'::jsonb, updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS skill_checklists (id BIGSERIAL PRIMARY KEY, candidate_name TEXT NOT NULL, job_title TEXT NOT NULL, submission_data JSONB NOT NULL, submitted_by TEXT, submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS audit_logs (id BIGSERIAL PRIMARY KEY, user_id INTEGER, username TEXT, role TEXT, action TEXT NOT NULL, details TEXT, ip_address TEXT, user_agent TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE INDEX IF NOT EXISTS audit_logs_created_at_idx ON audit_logs(created_at DESC);
  CREATE TABLE IF NOT EXISTS legacy_imports (id BIGSERIAL PRIMARY KEY, source_system TEXT NOT NULL, source_id TEXT NOT NULL, target_submission_id BIGINT, imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(source_system,source_id));`);
  const username=process.env.SUPERADMIN_USERNAME; const password=process.env.SUPERADMIN_PASSWORD;
  if(username&&password){const existing=await pool.query('SELECT id FROM users WHERE lower(username)=lower($1)',[username]);if(!existing.rowCount){const hash=await bcrypt.hash(password,12);await pool.query("INSERT INTO users(username,email,password_hash,role,is_protected) VALUES($1,$2,$3,'superadmin',TRUE)",[username,process.env.SUPERADMIN_EMAIL||null,hash]);console.log('Initial protected Super Admin created.');}else if(process.env.SUPERADMIN_EMAIL){await pool.query('UPDATE users SET email=$1 WHERE id=$2',[process.env.SUPERADMIN_EMAIL,existing.rows[0].id]);}}
 })().catch(e=>{dbReady=null;throw e;});
 return dbReady;
}
app.use('/api',asyncRoute(async(req,res,next)=>{await initDatabase();next()}));
const auth=asyncRoute(async(req,res,next)=>{const h=req.headers.authorization||'';if(!h.startsWith('Bearer '))return res.status(401).json({error:'Sign in required'});try{const p=jwt.verify(h.slice(7),secret);const q=await pool.query('SELECT id,username,email,role,is_protected,full_name,designation FROM users WHERE id=$1',[p.id]);if(!q.rowCount)return res.status(401).json({error:'Account unavailable'});req.user=q.rows[0];next()}catch{return res.status(401).json({error:'Session expired. Please sign in again.'})}});
const clientIp=req=>String(req.headers['x-nf-client-connection-ip']||req.headers['x-forwarded-for']||req.socket?.remoteAddress||'Unknown').split(',')[0].trim();
async function writeAudit(req,action,details=''){
 try{await pool.query('INSERT INTO audit_logs(user_id,username,role,action,details,ip_address,user_agent) VALUES($1,$2,$3,$4,$5,$6,$7)',[req.user?.id||null,req.user?.username||null,req.user?.role||null,String(action).slice(0,120),String(details||'').slice(0,1000),clientIp(req),String(req.headers['user-agent']||'Unknown').slice(0,1000)]);}catch(e){console.error('Audit log write failed:',e.message);}
}
const allow=(...roles)=>(req,res,next)=>roles.includes(req.user?.role)?next():res.status(403).json({error:'You do not have permission for this action'});
app.post('/api/auth/login',asyncRoute(async(req,res)=>{const identifier=String(req.body.username||req.body.identifier||'').trim();const password=String(req.body.password||'');const q=await pool.query('SELECT * FROM users WHERE lower(username)=lower($1) OR lower(email)=lower($1) LIMIT 1',[identifier]);const u=q.rows[0];if(!u||!(await bcrypt.compare(password,u.password_hash))){await writeAudit({headers:req.headers,socket:req.socket,user:null},'Login failed','Attempted identifier: '+identifier);return res.status(401).json({error:'Invalid username/email or password'});}const token=jwt.sign({id:u.id},secret,{expiresIn:'12h'});req.user=u;await writeAudit(req,'Login successful','Signed in successfully');res.json({token,user:{id:u.id,username:u.username,email:u.email,role:u.role,isProtected:u.is_protected,fullName:u.full_name,designation:u.designation}})}));
app.get('/api/auth/me',auth,(req,res)=>res.json(req.user));
app.patch('/api/auth/password',auth,asyncRoute(async(req,res)=>{const currentPassword=String(req.body?.currentPassword||''),newPassword=String(req.body?.newPassword||'');if(newPassword.length<10)return res.status(400).json({error:'New password must be at least 10 characters.'});const q=await pool.query('SELECT password_hash FROM users WHERE id=$1',[req.user.id]);if(!q.rowCount||!(await bcrypt.compare(currentPassword,q.rows[0].password_hash)))return res.status(400).json({error:'Current password is incorrect.'});await pool.query('UPDATE users SET password_hash=$1 WHERE id=$2',[await bcrypt.hash(newPassword,12),req.user.id]);await writeAudit(req,'Own password changed','User changed their own password');res.json({success:true});}));
app.post('/api/audit',auth,asyncRoute(async(req,res)=>{const action=String(req.body?.action||'').trim();if(!action)return res.status(400).json({error:'Activity name is required'});await writeAudit(req,action,String(req.body?.details||''));res.json({success:true});}));
app.get('/api/audit/logins',auth,asyncRoute(async(req,res)=>{if(req.user.role!=='superadmin'||!req.user.is_protected)return res.status(403).json({error:'Protected Super Admin access required'});const page=Math.max(1,Number.parseInt(req.query.page||'1',10)||1);const limit=50;const offset=(page-1)*limit;const [rows,count]=await Promise.all([pool.query("SELECT id,username,role,action,details,ip_address AS \"ipAddress\",user_agent AS \"userAgent\",created_at AS \"createdAt\" FROM audit_logs WHERE action IN ('Login successful','Login failed','User account created','User signed out') ORDER BY created_at DESC LIMIT $1 OFFSET $2",[limit,offset]),pool.query("SELECT COUNT(*)::int AS total FROM audit_logs WHERE action IN ('Login successful','Login failed','User account created','User signed out')")]);res.set('Cache-Control','no-store').json({rows:rows.rows,total:count.rows[0].total,page,limit,totalPages:Math.max(1,Math.ceil(count.rows[0].total/limit))});}));
app.get('/api/audit',auth,asyncRoute(async(req,res)=>{if(req.user.role!=='superadmin'||!req.user.is_protected)return res.status(403).json({error:'Protected Super Admin access required'});const page=Math.max(1,Number.parseInt(req.query.page||'1',10)||1);const limit=50;const offset=(page-1)*limit;const [rows,count]=await Promise.all([pool.query(`SELECT id,username,role,action,details,ip_address AS "ipAddress",user_agent AS "userAgent",created_at AS "createdAt" FROM audit_logs WHERE action NOT LIKE 'GET %' AND action NOT IN ('Login successful','Login failed','User account created','User signed out') AND details IS DISTINCT FROM 'Authenticated API activity' ORDER BY created_at DESC LIMIT $1 OFFSET $2`,[limit,offset]),pool.query(`SELECT COUNT(*)::int AS total FROM audit_logs WHERE action NOT LIKE 'GET %' AND action NOT IN ('Login successful','Login failed','User account created','User signed out') AND details IS DISTINCT FROM 'Authenticated API activity'`)]);res.set('Cache-Control','no-store').json({rows:rows.rows,total:count.rows[0].total,page,limit,totalPages:Math.max(1,Math.ceil(count.rows[0].total/limit))});}));
app.post('/api/auth/logout',(req,res)=>res.json({success:true}));

app.get('/api/users',auth,allow('superadmin','admin'),asyncRoute(async(req,res)=>{
 const sql=req.user.role==='superadmin'&&req.user.is_protected
  ? "SELECT id,username,email,role,is_protected AS \"isProtected\",full_name AS \"fullName\",designation,created_at AS \"createdAt\" FROM users ORDER BY created_at DESC"
  : "SELECT id,username,email,role,is_protected AS \"isProtected\",full_name AS \"fullName\",designation,created_at AS \"createdAt\" FROM users WHERE role='recruiter' ORDER BY created_at DESC";
 const q=await pool.query(sql);res.set('Cache-Control','no-store').json(q.rows);
}));
app.post('/api/users',auth,asyncRoute(async(req,res)=>{
 const {name,email,password,designation,role}=req.body||{};
 const allowed=req.user.role==='superadmin'&&req.user.is_protected?['admin','recruiter']:req.user.role==='admin'?['recruiter']:[];
 if(!allowed.includes(role))return res.status(403).json({error:'You do not have permission to create this role.'});
 if(typeof name!=='string'||name.trim().length<2||name.trim().length>100)return res.status(400).json({error:'Enter a valid full name.'});
 if(typeof email!=='string'||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))return res.status(400).json({error:'A valid email address is required.'});
 if(typeof password!=='string'||password.length<10)return res.status(400).json({error:'Password must be at least 10 characters.'});
 const usernameBase=(email.split('@')[0]||name).toLowerCase().replace(/[^a-z0-9._-]/g,'').slice(0,30)||'user';
 const username=usernameBase+'_'+Date.now().toString(36).slice(-5);
 const hash=await bcrypt.hash(password,12);
 try{const q=await pool.query('INSERT INTO users(username,email,password_hash,role,full_name,designation) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,username,email,role,is_protected AS "isProtected",full_name AS "fullName",designation,created_at AS "createdAt"',[username,email.trim(),hash,role,name.trim(),String(designation||'').trim()||null]);await writeAudit(req,'User account created',name.trim()+' ('+role+')');res.status(201).json(q.rows[0]);}
 catch(e){if(e.code==='23505')return res.status(409).json({error:'This email address is already registered.'});throw e;}
}));
app.patch('/api/users/:id/password',auth,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id),password=req.body?.password;
 if(!Number.isInteger(id)||id<=0||typeof password!=='string'||password.length<10)return res.status(400).json({error:'Valid account and password (minimum 10 characters) are required.'});
 const q=await pool.query('SELECT id,role,is_protected FROM users WHERE id=$1',[id]);if(!q.rowCount)return res.status(404).json({error:'Account not found.'});
 const t=q.rows[0],can=(req.user.role==='superadmin'&&req.user.is_protected&&!t.is_protected&&id!==req.user.id)||(req.user.role==='admin'&&t.role==='recruiter');
 if(!can)return res.status(403).json({error:'You cannot change this account password.'});
 await pool.query('UPDATE users SET password_hash=$1 WHERE id=$2',[await bcrypt.hash(password,12),id]);await writeAudit(req,'User password reset','Account ID '+id);res.json({success:true});
}));
app.delete('/api/users/:id',auth,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Invalid account.'});
 const q=await pool.query('SELECT id,role,is_protected FROM users WHERE id=$1',[id]);if(!q.rowCount)return res.status(404).json({error:'Account not found.'});
 const t=q.rows[0],can=(req.user.role==='superadmin'&&req.user.is_protected&&id!==req.user.id&&!t.is_protected&&(t.role==='admin'||t.role==='recruiter'))||(req.user.role==='admin'&&t.role==='recruiter');
 if(!can)return res.status(403).json({error:'You cannot delete this account.'});
 await pool.query('DELETE FROM users WHERE id=$1',[id]);await writeAudit(req,'User account deleted','Account ID '+id);res.json({success:true});
}));

app.get('/api/skill-checklist-configs',asyncRoute(async(req,res)=>{const q=await pool.query('SELECT job_id AS "jobId",job_title AS "jobTitle",category,skills FROM skill_checklist_configs');res.set('Cache-Control','no-store').json(q.rows)}));
app.put('/api/skill-checklist-configs/:jobId',auth,allow('superadmin','admin'),asyncRoute(async(req,res)=>{const id=String(req.params.jobId||'');const {jobTitle,category,skills}=req.body||{};if(!/^[a-z0-9-]{1,100}$/.test(id)||typeof jobTitle!=='string'||!jobTitle.trim()||!['nursing','allied','clinical'].includes(category)||!Array.isArray(skills)||skills.some(x=>typeof x!=='string'))return res.status(400).json({error:'Invalid checklist configuration'});const q=await pool.query(`INSERT INTO skill_checklist_configs(job_id,job_title,category,skills,updated_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(job_id) DO UPDATE SET job_title=EXCLUDED.job_title,category=EXCLUDED.category,skills=EXCLUDED.skills,updated_by=EXCLUDED.updated_by,updated_at=NOW() RETURNING job_id AS "jobId",job_title AS "jobTitle",category,skills`,[id,jobTitle.trim(),category,JSON.stringify(skills),req.user.username]);await writeAudit(req,'Checklist skills updated',jobTitle.trim()+' ('+skills.length+' skills)');res.json(q.rows[0])}));
async function saveSubmission(data,submittedBy){if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Valid submissionData is required');const name=String(data.candidate?.fullName||'').trim().slice(0,200);const title=String(data.job?.title||'').trim().slice(0,200);if(!name||!title)throw new Error('Candidate name and job title are required');const q=await pool.query('INSERT INTO skill_checklists(candidate_name,job_title,submission_data,submitted_by) VALUES($1,$2,$3,$4) RETURNING id,candidate_name AS "candidateName",job_title AS "jobTitle",submitted_at AS "submittedAt"',[name,title,JSON.stringify(data),submittedBy]);return q.rows[0]}
app.post('/api/public/skill-checklists',asyncRoute(async(req,res)=>{try{res.status(201).json(await saveSubmission(req.body?.submissionData,'Public checklist'))}catch(e){res.status(400).json({error:e.message})}}));
app.post('/api/skill-checklists',auth,allow('superadmin','admin','recruiter'),asyncRoute(async(req,res)=>{try{const saved=await saveSubmission(req.body?.submissionData,req.user.username);await writeAudit(req,'Checklist submitted','Submission ID '+saved.id);res.status(201).json(saved)}catch(e){res.status(400).json({error:e.message})}}));
app.post('/api/admin/import-legacy-checklists',auth,asyncRoute(async(req,res)=>{
 if(req.user.role!=='superadmin'||!req.user.is_protected)return res.status(403).json({error:'Protected Super Admin access required'});
 const source=String(req.body?.source||'');
 const rows=req.body?.rows;
 if(source!=='healthrecruit-ats'||!Array.isArray(rows)||rows.length<1||rows.length>500)return res.status(400).json({error:'A batch of 1–500 legacy checklist records is required.'});
 for(const row of rows){
  const data=row?.submissionData;
  if(!row?.sourceId||!data||typeof data!=='object'||Array.isArray(data)||!String(data.candidate?.fullName||'').trim()||!String(data.job?.title||'').trim()||!Number.isFinite(Date.parse(row.submittedAt)))return res.status(400).json({error:'One or more legacy checklist records are incomplete or invalid.'});
 }
 const client=await pool.connect();
 let imported=0,skipped=0;
 try{
  await client.query('BEGIN');
  for(const row of rows){
   const marker=await client.query('INSERT INTO legacy_imports(source_system,source_id) VALUES($1,$2) ON CONFLICT(source_system,source_id) DO NOTHING RETURNING id',['healthrecruit-ats',String(row.sourceId)]);
   if(!marker.rowCount){skipped++;continue;}
   const data=row.submissionData;
   const saved=await client.query('INSERT INTO skill_checklists(candidate_name,job_title,submission_data,submitted_by,submitted_at) VALUES($1,$2,$3,$4,$5) RETURNING id',[
    String(data.candidate.fullName).trim().slice(0,200),
    String(data.job.title).trim().slice(0,200),
    JSON.stringify(data),
    ('Legacy ATS · '+String(row.submittedBy||'Unknown')).slice(0,200),
    new Date(row.submittedAt)
   ]);
   await client.query('UPDATE legacy_imports SET target_submission_id=$1 WHERE id=$2',[saved.rows[0].id,marker.rows[0].id]);
   imported++;
  }
  await client.query('INSERT INTO audit_logs(user_id,username,role,action,details,ip_address,user_agent) VALUES($1,$2,$3,$4,$5,$6,$7)',[req.user.id,req.user.username,req.user.role,'Legacy checklist import completed',imported+' imported, '+skipped+' already imported from healthrecruit-ats',clientIp(req),String(req.headers['user-agent']||'Unknown').slice(0,1000)]);
  await client.query('COMMIT');
  res.set('Cache-Control','no-store').json({success:true,imported,skipped,total:rows.length});
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}));
app.get('/api/skill-checklists',auth,allow('superadmin','admin'),asyncRoute(async(req,res)=>{const q=await pool.query('SELECT id,candidate_name AS "candidateName",job_title AS "jobTitle",submitted_by AS "submittedBy",submitted_at AS "submittedAt" FROM skill_checklists ORDER BY submitted_at DESC');res.set('Cache-Control','no-store').json(q.rows)}));
app.get('/api/skill-checklists/permissions',auth,allow('superadmin','admin'),(req,res)=>res.json({canDelete:req.user.role==='superadmin'&&req.user.is_protected}));
app.get('/api/skill-checklists/:id',auth,allow('superadmin','admin'),asyncRoute(async(req,res)=>{const q=await pool.query('SELECT id,candidate_name AS "candidateName",job_title AS "jobTitle",submission_data AS "submissionData",submitted_by AS "submittedBy",submitted_at AS "submittedAt" FROM skill_checklists WHERE id=$1',[req.params.id]);if(!q.rowCount)return res.status(404).json({error:'Submission not found'});res.set('Cache-Control','no-store').json(q.rows[0])}));
app.delete('/api/skill-checklists/:id',auth,asyncRoute(async(req,res)=>{if(req.user.role!=='superadmin'||!req.user.is_protected)return res.status(403).json({error:'Protected Super Admin access required'});const q=await pool.query('DELETE FROM skill_checklists WHERE id=$1 RETURNING id',[req.params.id]);if(!q.rowCount)return res.status(404).json({error:'Submission not found'});await writeAudit(req,'Checklist submission deleted','Submission ID '+q.rows[0].id);res.json({success:true,id:q.rows[0].id})}));
app.get('/api/health',asyncRoute(async(req,res)=>{await pool.query('SELECT 1');res.json({ok:true,database:'neon-postgresql'})}));
// Serve the frontend directly from the same Node.js app for cPanel/Passenger hosting.
const publicDirectory = path.resolve(process.cwd(), 'public');
app.use(express.static(publicDirectory, {
  etag: true,
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.endsWith('service-worker.js') || filePath.endsWith('manifest.webmanifest')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

app.use('/api',(err,req,res,next)=>{console.error(err);res.status(500).json({error:'Server error'});});
export { app, initDatabase };

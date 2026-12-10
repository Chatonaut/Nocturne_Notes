'use strict';
// Storage for the current Nocturne Notes project format.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {CipherDB}=require('./cipher-db');
const {sanitizeHTML}=require('./html-content');
const {note:validNote,noteBatch}=require('./ipc-contract');
const {encryptedFile,sameFile,assertReplaceable,publishCopy,withProjectTemp}=require('./project-files');
const attachments=require('./attachments');

const FORMAT_V3='nocturne-notes-v3';
const USER_VERSION=5;
const READ_ONLY_USER_VERSION=4;
const LEGACY_USER_VERSION=3;
const RECOVERY_SCHEMA='CREATE TABLE IF NOT EXISTS protected_recovery(id TEXT PRIMARY KEY,title TEXT NOT NULL,html TEXT NOT NULL,updated_at INTEGER NOT NULL,base_updated_at INTEGER,generation INTEGER NOT NULL DEFAULT 0 CHECK(generation>=0)) STRICT';
const MAX_TITLE=250;
const MAX_HTML=5_000_000;
const MAX_FOLDERS=50;
const MAX_FOLDER_NAME=50;
const MAX_TAG_NAME=20;
const MAX_TAGS_PER_NOTE=20;
const SORT_MODES=new Set(['manual','title','created','updated']);
const SORT_DIRECTIONS=new Set(['asc','desc']);

function id(){return crypto.randomUUID();}
function passwordBytes(value){
 if(!Buffer.isBuffer(value)||value.length===0||value.length>4096)throw new Error('Неверный пароль');
 return Buffer.from(value);
}
function normalizeName(value,max,label){
 if(typeof value!=='string')throw new Error('Некорректное название '+label);
 const name=value.trim().normalize('NFC');
 const length=[...name].length;
 if(!length||length>max)throw new Error('Название '+label+' должно содержать от 1 до '+max+' символов');
 if(/[\u0000-\u001f\u007f]/u.test(name))throw new Error('Название '+label+' содержит недопустимые символы');
 return name;
}
// Locale-independent, normalization-aware case folding for stable project keys.
// The explicit expansions cover common Unicode folds not performed by lowercase().
function nameKey(value){
 return value.normalize('NFKC').toLowerCase().replace(/ß/g,'ss').replace(/ς/g,'σ').replace(/ſ/g,'s').normalize('NFC');
}
function normalizeSchema(sql){
 return sql.replace(/^CREATE TABLE IF NOT EXISTS /i,'CREATE TABLE ').replace(/;\s*$/,'')
  .match(/'(?:''|[^'])*'|[a-z_][a-z0-9_]*|[^\s]/gi).map(token=>token.startsWith("'")?token:token.toLowerCase()).join(' ');
}
function schemaSql(){
 return [
  'PRAGMA foreign_keys=ON;',
  'CREATE TABLE project_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;',
  'INSERT INTO project_meta(key,value) VALUES (\'format\',\''+FORMAT_V3+'\');',
  'INSERT INTO project_meta(key,value) VALUES (\'created_at\',\''+Date.now()+'\');',
  'CREATE TABLE folders(id TEXT PRIMARY KEY,name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 50),name_key TEXT NOT NULL UNIQUE,sort_order INTEGER NOT NULL CHECK(sort_order>=0),expanded INTEGER NOT NULL DEFAULT 1 CHECK(expanded IN(0,1))) STRICT;',
  'CREATE TABLE tags(id TEXT PRIMARY KEY,name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 20),name_key TEXT NOT NULL UNIQUE) STRICT;',
  'CREATE TABLE notes(id TEXT PRIMARY KEY,title TEXT NOT NULL,html TEXT NOT NULL,folder_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,sort_order INTEGER NOT NULL CHECK(sort_order>=0),pin_order INTEGER CHECK(pin_order>=0),created_at INTEGER,updated_at INTEGER NOT NULL,read_only INTEGER NOT NULL DEFAULT 0 CHECK(read_only IN(0,1)),edit_generation INTEGER NOT NULL DEFAULT 0 CHECK(edit_generation>=0)) STRICT;',
  'CREATE UNIQUE INDEX pin_order_unique ON notes(pin_order) WHERE pin_order IS NOT NULL;',
  'CREATE INDEX notes_group_order ON notes(folder_id,sort_order,id);',
  'CREATE INDEX notes_created ON notes(created_at);',
  'CREATE INDEX notes_updated ON notes(updated_at);',
  'CREATE TABLE note_tags(note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,PRIMARY KEY(note_id,tag_id)) STRICT;',
  'CREATE INDEX tags_reverse ON note_tags(tag_id,note_id);',
  'CREATE TABLE note_trash(id TEXT PRIMARY KEY,title TEXT NOT NULL,html TEXT NOT NULL,original_folder_id TEXT,sort_order INTEGER NOT NULL CHECK(sort_order>=0),created_at INTEGER,updated_at INTEGER NOT NULL,deleted_at INTEGER NOT NULL,read_only INTEGER NOT NULL DEFAULT 0 CHECK(read_only IN(0,1)),edit_generation INTEGER NOT NULL DEFAULT 0 CHECK(edit_generation>=0)) STRICT;',
  'CREATE TABLE trash_note_tags(note_id TEXT NOT NULL REFERENCES note_trash(id) ON DELETE CASCADE,tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,PRIMARY KEY(note_id,tag_id)) STRICT;',
  'CREATE INDEX trash_deleted ON note_trash(deleted_at DESC,id);',
  'CREATE TABLE project_state(singleton INTEGER PRIMARY KEY CHECK(singleton=1),project_id TEXT NOT NULL,active_id TEXT NOT NULL REFERENCES notes(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,sort_mode TEXT NOT NULL DEFAULT \'manual\' CHECK(sort_mode IN(\'manual\',\'title\',\'created\',\'updated\')),sort_direction TEXT NOT NULL DEFAULT \'asc\' CHECK(sort_direction IN(\'asc\',\'desc\')),inbox_folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)) STRICT;',
  'CREATE TABLE capture_drafts(request_id TEXT PRIMARY KEY,revision INTEGER NOT NULL CHECK(revision>0),title TEXT NOT NULL,body TEXT NOT NULL,updated_at INTEGER NOT NULL) STRICT;',
  'CREATE TABLE capture_receipts(request_id TEXT PRIMARY KEY,revision INTEGER NOT NULL CHECK(revision>0),note_id TEXT NOT NULL,committed_at INTEGER NOT NULL) STRICT;',
  'CREATE TRIGGER folder_limit_insert BEFORE INSERT ON folders WHEN (SELECT count(*) FROM folders)>=50 BEGIN SELECT RAISE(ABORT,\'folder limit\'); END;',
  'CREATE TRIGGER note_tags_limit_insert BEFORE INSERT ON note_tags WHEN (SELECT count(*) FROM note_tags WHERE note_id=NEW.note_id)>=20 BEGIN SELECT RAISE(ABORT,\'tag limit\'); END;',
  'CREATE TRIGGER note_tags_limit_update BEFORE UPDATE OF note_id,tag_id ON note_tags WHEN (SELECT count(*) FROM note_tags AS current WHERE current.note_id=NEW.note_id AND NOT(current.note_id=OLD.note_id AND current.tag_id=OLD.tag_id))>=20 BEGIN SELECT RAISE(ABORT,\'tag limit\'); END;',
  'CREATE TRIGGER trash_tags_limit_insert BEFORE INSERT ON trash_note_tags WHEN (SELECT count(*) FROM trash_note_tags WHERE note_id=NEW.note_id)>=20 BEGIN SELECT RAISE(ABORT,\'tag limit\'); END;',
  'CREATE TRIGGER trash_tags_limit_update BEFORE UPDATE OF note_id,tag_id ON trash_note_tags WHEN (SELECT count(*) FROM trash_note_tags AS current WHERE current.note_id=NEW.note_id AND NOT(current.note_id=OLD.note_id AND current.tag_id=OLD.tag_id))>=20 BEGIN SELECT RAISE(ABORT,\'tag limit\'); END;',
  'CREATE TRIGGER notes_id_not_in_trash_insert BEFORE INSERT ON notes WHEN EXISTS(SELECT 1 FROM note_trash WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,\'live/trash identity collision\'); END;',
  'CREATE TRIGGER notes_id_not_in_trash_update BEFORE UPDATE OF id ON notes WHEN EXISTS(SELECT 1 FROM note_trash WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,\'live/trash identity collision\'); END;',
  'CREATE TRIGGER trash_id_not_live_insert BEFORE INSERT ON note_trash WHEN EXISTS(SELECT 1 FROM notes WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,\'live/trash identity collision\'); END;',
  'CREATE TRIGGER trash_id_not_live_update BEFORE UPDATE OF id ON note_trash WHEN EXISTS(SELECT 1 FROM notes WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,\'live/trash identity collision\'); END;',
  'CREATE TRIGGER project_state_required BEFORE DELETE ON project_state BEGIN SELECT RAISE(ABORT,\'project state required\'); END;',
  'CREATE TRIGGER project_must_keep_note BEFORE DELETE ON notes WHEN (SELECT count(*) FROM notes)<=1 BEGIN SELECT RAISE(ABORT,\'project must keep one live note\'); END;',
  ...attachments.ATTACHMENT_SCHEMA,
  `PRAGMA user_version=${USER_VERSION};`
 ].join('\n');
}
const requiredDefinitions=schemaSql().split('\n').filter(line=>line.startsWith('CREATE ')).map(ddl=>{
 const [,type,name]=/^CREATE (?:UNIQUE )?(TABLE|INDEX|TRIGGER) (\w+)/.exec(ddl);
 return {type,name,current:normalizeSchema(ddl),legacy:normalizeSchema(ddl.replace(/,read_only INTEGER.*(?=\) STRICT;)/,''))};
});
function openDatabase(filePath,password,create=false){
 if(password)return new CipherDB(filePath,password,create);
 return new DatabaseSync(filePath);
}
function newProjectV3(filePath,options={}){
 const directory=path.dirname(filePath);
 // Windows can reject recursive mkdir on a drive root that already exists.
 if(!fs.statSync(directory,{throwIfNoEntry:false})?.isDirectory())fs.mkdirSync(directory,{recursive:true});
 return withProjectTemp(filePath,tmp=>{
  initializeProject(tmp,options);
  publishCopy(tmp,filePath);
  return filePath;
 });
}
// The caller owns a private staging directory. No public path exists until
// the fully written and verified database is ready to be published.
function initializeProject(filePath,options){
 const entries=Array.isArray(options)?options:(Array.isArray(options.notes)?options.notes:[options.initialNote||{}]);
 const password=Array.isArray(options)?null:(options.password||null);
 if(fs.existsSync(filePath))throw new Error('Файл проекта уже существует');
 fs.mkdirSync(path.dirname(filePath),{recursive:true});
 const key=password?passwordBytes(password):null;
 let db,reserved=false;
 try{
  const fd=fs.openSync(filePath,'wx');reserved=true;fs.closeSync(fd);
  db=openDatabase(filePath,key,true);
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
  db.exec(schemaSql());
  const initialNotes=(entries.length?entries:[{}]).map(initial=>{
   const noteId=typeof initial.id==='string'?initial.id:id();
   const title=typeof initial.title==='string'?initial.title:'Без названия';
   const html=sanitizeHTML(typeof initial.html==='string'?initial.html:'<p></p>');
   if(!validNote({id:noteId,title,html})||html.length>MAX_HTML)throw new Error('Некорректная начальная заметка');
   const now=Date.now();
   return {id:noteId,title:title===''?'':title.trim()||'Без названия',html,createdAt:Number.isSafeInteger(initial.createdAt)?initial.createdAt:now,updatedAt:Number.isSafeInteger(initial.updatedAt)?initial.updatedAt:now};
  });
  const insert=db.prepare('INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at) VALUES(?,?,?,NULL,?,NULL,?,?)');
  initialNotes.forEach((note,index)=>insert.run(note.id,note.title,note.html,index,note.createdAt,note.updatedAt));
  db.prepare('INSERT INTO project_state(singleton,project_id,active_id,sort_mode,sort_direction,inbox_folder_id,revision) VALUES(1,?,?,\'manual\',\'asc\',NULL,0)').run(typeof options.projectId==='string'?options.projectId:id(),initialNotes[0].id);
  const integrity=db.prepare('PRAGMA integrity_check').get();
  if(integrity?.integrity_check!=='ok')throw new Error('Не удалось проверить новый проект');
  if(password){
   const cipher=db.prepare('PRAGMA cipher_integrity_check').all();
   if(cipher.some(row=>Object.values(row).some(value=>value!=='ok')))throw new Error('Не удалось проверить новый проект');
  }
 }catch(error){
  try{db?.close();}catch{}
  try{if(reserved&&fs.existsSync(filePath))fs.unlinkSync(filePath);}catch{}
  throw error;
 }finally{
  try{db?.close();}catch{}
  key?.fill(0);
 }
 return filePath;
}
class ProjectStoreV3{
 constructor(filePath,password=null,{migrationSource=false}={}){
  this.path=filePath;
  this.formatVersion=3;
  this.encrypted=encryptedFile(filePath);
  if(this.encrypted&&!password)throw new Error('Требуется пароль');
  this.password=this.encrypted?passwordBytes(password):null;
  this.db=null;
  try{
   const header=Buffer.alloc(16),fd=fs.openSync(filePath,'r');
   try{fs.readSync(fd,header,0,16,0);}finally{fs.closeSync(fd);}
   if(header.toString('utf8')!=='SQLite format 3\u0000'&&!this.encrypted)throw new Error('Неподдерживаемый файл проекта .ns');
   this.db=openDatabase(filePath,this.password);
   this.db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;');
   const format=this.meta('format');
   if(format!==FORMAT_V3){
    const error=new Error('Этот проект создан в другом формате.');
    error.code='ERR_NOCTURNE_FORMAT_MISMATCH';throw error;
   }
   const version=this.db.prepare('PRAGMA user_version').get().user_version;
   this.schemaVersion=version;
   if(![USER_VERSION,READ_ONLY_USER_VERSION,LEGACY_USER_VERSION].includes(version)){
    throw Object.assign(new Error('Несовместимая версия структуры проекта'),{code:'ERR_NOCTURNE_SCHEMA_MISMATCH'});
   }
   this.validateSchema();
   const state=this.db.prepare('SELECT singleton,project_id,active_id,sort_mode,sort_direction,revision FROM project_state WHERE singleton=1').get();
   const count=this.db.prepare('SELECT count(*) AS n FROM notes').get().n;
   if(!state||!validNote({id:state.project_id,title:'',html:''})||!SORT_MODES.has(state.sort_mode)||!SORT_DIRECTIONS.has(state.sort_direction)||!Number.isSafeInteger(state.revision)||state.revision<0||count<1||!this.db.prepare('SELECT 1 FROM notes WHERE id=?').get(state.active_id))throw new Error('Проект не содержит корректной активной заметки');
   if(this.db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Нарушены связи в проекте');
   if(this.db.prepare('SELECT 1 FROM notes INNER JOIN note_trash USING(id) LIMIT 1').get())throw new Error('Нарушены связи в проекте');
   if(version!==USER_VERSION&&!migrationSource){
    throw Object.assign(new Error('Откройте копию проекта в формате 3.1'),{code:'ERR_NOCTURNE_MIGRATION_REQUIRED'});
   }
   if(migrationSource&&(version===USER_VERSION||this.db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete'))throw new Error('Неподдерживаемый файл проекта .ns');
   this.db.exec('PRAGMA busy_timeout=0; PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;');
  }catch(cause){
   try{this.db?.close();}catch{}this.db=null;
   this.password?.fill(0);this.password=null;
   if(['ERR_NOCTURNE_FORMAT_MISMATCH','ERR_NOCTURNE_SCHEMA_MISMATCH','ERR_NOCTURNE_MIGRATION_REQUIRED'].includes(cause.code))throw cause;
   if(/locked|busy/i.test(String(cause.message)))throw new Error('Проект уже открыт или заблокирован',{cause});
   if(this.encrypted&&!/Требуется пароль/.test(String(cause.message)))throw new Error('Неверный пароль или файл поврежден',{cause});
   throw new Error('Это не проект Nocturne Notes или файл поврежден',{cause});
  }
 }
 validateSchema(){
  const tables=new Set(this.db.prepare('PRAGMA table_list').all().filter(row=>row.schema==='main'&&row.strict===1).map(row=>row.name));
  const objects=new Map(this.db.prepare("SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*'").all().map(row=>[row.name,normalizeSchema(row.sql)]));
  // Compare required constraints and trigger bodies without depending on
  // SQLite's formatting of the stored DDL. Data checks below are bounded.
  const legacy=this.schemaVersion===LEGACY_USER_VERSION;
  for(const {type,name,current,legacy:previous} of requiredDefinitions){
   if(name.startsWith('attachment_')&&this.schemaVersion<USER_VERSION)continue;
   if(type==='TABLE'&&!tables.has(name)||objects.get(name)!==(legacy?previous:current))throw new Error('Неполная структура проекта');
   objects.delete(name);
  }
  if(objects.has('protected_recovery')){
   const expected=legacy?RECOVERY_SCHEMA.replace(/,base_updated_at INTEGER.*(?=\) STRICT)/,''):RECOVERY_SCHEMA;
   if(!tables.has('protected_recovery')||objects.get('protected_recovery')!==normalizeSchema(expected))throw new Error('Неполная структура проекта');
   objects.delete('protected_recovery');
  }
  if(objects.size)throw new Error('Неполная структура проекта');
 }
 close(){if(this.db){this.db.close();this.db=null;}if(this.password){this.password.fill(0);this.password=null;}}
 verifyPassword(password){return !!this.password&&Buffer.isBuffer(password)&&password.length===this.password.length&&crypto.timingSafeEqual(password,this.password);}
 meta(key){const row=this.db.prepare('SELECT value FROM project_meta WHERE key=?').get(key);return row?.value??null;}
 setMeta(key,value){this.db.prepare('INSERT INTO project_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,String(value));}
 revision(){return this.db.prepare('SELECT revision FROM project_state WHERE singleton=1').get().revision;}
 activeId(){return this.db.prepare('SELECT active_id FROM project_state WHERE singleton=1').get().active_id;}
 projectId(){return this.db.prepare('SELECT project_id FROM project_state WHERE singleton=1').get().project_id;}
 transaction(fn){
  this.db.exec('BEGIN IMMEDIATE');
  try{const value=fn();this.db.exec('COMMIT');return value;}
  catch(error){try{this.db.exec('ROLLBACK');}catch{}throw error;}
 }
 touchRevision(){this.db.exec('UPDATE project_state SET revision=revision+1 WHERE singleton=1');}
 folderRows(){return this.db.prepare('SELECT id,name,sort_order AS sortOrder,expanded FROM folders ORDER BY sort_order,id').all().map(row=>({...row,expanded:!!row.expanded}));}
 tagRows(){return this.db.prepare('SELECT id,name FROM tags ORDER BY name_key,id').all();}
 noteRows(){
  const protection=this.schemaVersion!==LEGACY_USER_VERSION?'read_only AS readOnly,edit_generation AS editGeneration':'0 AS readOnly,0 AS editGeneration';
  const count=this.schemaVersion===USER_VERSION?'(SELECT count(*) FROM attachment_refs WHERE note_id=notes.id)':'0';
  const rows=this.db.prepare(`SELECT id,title,html,folder_id AS folderId,sort_order AS sortOrder,pin_order AS pinOrder,created_at AS createdAt,updated_at AS updatedAt,${protection},${count} AS attachmentCount FROM notes`).all();
  const tags=this.db.prepare('SELECT note_id AS noteId,tag_id AS tagId FROM note_tags ORDER BY tag_id').all();
  const byNote=new Map();
  for(const row of tags){if(!byNote.has(row.noteId))byNote.set(row.noteId,[]);byNote.get(row.noteId).push(row.tagId);}
  return rows.map(row=>({...row,readOnly:!!row.readOnly,pinned:row.pinOrder!==null,tags:byNote.get(row.id)||[]}));
 }
 sortNotes(notes,folders,state,locale){
  const folderOrder=new Map(folders.map((f,i)=>[f.id,i]));
  const collator=state.sortMode==='title'?new Intl.Collator(locale,{numeric:true,sensitivity:'base'}):null;
  const ru=String(locale).startsWith('ru');
  const display=title=>title===''?(ru?'Новая заметка':'New note'):title==='Без названия'?(ru?'Без названия':'Untitled'):title;
  const direction=state.sortDirection==='desc'?-1:1;
  const compare=(a,b)=>{
   if(a.pinOrder!==null||b.pinOrder!==null){
    if(a.pinOrder===null)return 1;if(b.pinOrder===null)return -1;
    return a.pinOrder-b.pinOrder||a.id.localeCompare(b.id);
   }
   const ag=a.folderId===null?folders.length:(folderOrder.get(a.folderId)??folders.length);
   const bg=b.folderId===null?folders.length:(folderOrder.get(b.folderId)??folders.length);
   if(ag!==bg)return ag-bg;
   let value=0;
   if(collator)value=collator.compare(display(a.title),display(b.title));
   else if(state.sortMode==='created'||state.sortMode==='updated'){
    const av=state.sortMode==='created'?a.createdAt:a.updatedAt,bv=state.sortMode==='created'?b.createdAt:b.updatedAt;
    if(av===null&&bv!==null)return 1;if(bv===null&&av!==null)return -1;
    if(av!==null&&bv!==null)value=av-bv;
   }
   if(value)return value*direction;
   return a.sortOrder-b.sortOrder||a.id.localeCompare(b.id);
  };
  return notes.sort(compare);
 }
 snapshot(locale='en'){
  const state=this.db.prepare('SELECT project_id AS projectId,active_id AS activeId,sort_mode AS sortMode,sort_direction AS sortDirection,revision FROM project_state WHERE singleton=1').get();
  const folders=this.folderRows();
  return {path:this.path,name:path.basename(this.path,'.ns'),formatVersion:3,encrypted:this.encrypted,...state,
   folders,tags:this.tagRows(),notes:this.sortNotes(this.noteRows(),folders,state,locale)};
 }
 noteContent(noteId){return this.db.prepare('SELECT id,title,html FROM notes WHERE id=?').get(noteId);}
 noteIdsInFolder(folderId){
  return this.db.prepare('SELECT id FROM notes WHERE folder_id=?').all(folderId).map(row=>row.id);
 }
 draftHasData(defaultTitles){
  const notes=this.db.prepare("SELECT title,html='<p></p>' AS empty,pin_order,read_only FROM notes LIMIT 2").all();
  if(notes.length!==1||!notes[0].empty||notes[0].pin_order!==null||notes[0].read_only||!defaultTitles.includes(notes[0].title))return true;
  return !!this.db.prepare('SELECT 1 WHERE EXISTS(SELECT 1 FROM folders) OR EXISTS(SELECT 1 FROM tags) OR EXISTS(SELECT 1 FROM note_trash) OR EXISTS(SELECT 1 FROM attachment_refs)').get()||this.captureHasData();
 }
 hasNote(noteId){return !!this.db.prepare('SELECT 1 FROM notes WHERE id=?').get(noteId);}
 noteReadOnly(noteId){return this.db.prepare('SELECT read_only FROM notes WHERE id=?').get(noteId)?.read_only!==0;}
 hasFolder(folderId){return folderId===null||!!this.db.prepare('SELECT 1 FROM folders WHERE id=?').get(folderId);}
 hasTag(tagId){return !!this.db.prepare('SELECT 1 FROM tags WHERE id=?').get(tagId);}
 createFolder(value){
  const name=normalizeName(value,MAX_FOLDER_NAME,'папки'),key=nameKey(name);
  return this.transaction(()=>{
   if(this.db.prepare('SELECT 1 FROM folders WHERE name_key=?').get(key))throw new Error('Папка с таким названием уже существует');
   const order=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM folders').get().n;
   const folder={id:id(),name,sortOrder:order,expanded:true};
   this.db.prepare('INSERT INTO folders(id,name,name_key,sort_order,expanded) VALUES(?,?,?,?,1)').run(folder.id,name,key,order);
   this.touchRevision();return folder;
  });
 }
 renameFolder(folderId,value){
  const name=normalizeName(value,MAX_FOLDER_NAME,'папки'),key=nameKey(name);
  return this.transaction(()=>{
   if(!this.db.prepare('SELECT 1 FROM folders WHERE id=?').get(folderId))throw new Error('Папка не найдена');
   const duplicate=this.db.prepare('SELECT id FROM folders WHERE name_key=?').get(key);
   if(duplicate&&duplicate.id!==folderId)throw new Error('Папка с таким названием уже существует');
   this.db.prepare('UPDATE folders SET name=?,name_key=? WHERE id=?').run(name,key,folderId);
   this.touchRevision();return this.folderRows();
  });
 }
 setFolderExpanded(folderId,expanded){
  if(typeof expanded!=='boolean')throw new Error('Некорректное состояние папки');
  return this.transaction(()=>{
   const result=this.db.prepare('UPDATE folders SET expanded=? WHERE id=?').run(expanded?1:0,folderId);
   if(!result.changes)throw new Error('Папка не найдена');
   this.touchRevision();return true;
  });
 }
 reorderFolders(ids){
  if(!Array.isArray(ids))throw new Error('Некорректный порядок папок');
  return this.transaction(()=>{
   const current=this.folderRows().map(f=>f.id),known=new Set(current);
   if(ids.length!==current.length||new Set(ids).size!==ids.length||!ids.every(x=>known.has(x)))throw new Error('Некорректный порядок папок');
   const update=this.db.prepare('UPDATE folders SET sort_order=? WHERE id=?');
   ids.forEach((folderId,index)=>update.run(index,folderId));
   this.touchRevision();return this.folderRows();
  });
 }
 createTag(value){
  const name=normalizeName(value,MAX_TAG_NAME,'тега'),key=nameKey(name);
  return this.transaction(()=>{
   if(this.db.prepare('SELECT 1 FROM tags WHERE name_key=?').get(key))throw new Error('Тег с таким названием уже существует');
   const tag={id:id(),name};
   this.db.prepare('INSERT INTO tags(id,name,name_key) VALUES(?,?,?)').run(tag.id,name,key);
   this.touchRevision();return tag;
  });
 }
 createTags(values){
  if(!Array.isArray(values)||values.length<1||values.length>20)throw Error('Invalid tag batch');
  const unique=new Map();for(const value of values){const name=normalizeName(value,MAX_TAG_NAME,'тега');unique.set(nameKey(name),name);}
  return this.transaction(()=>{
   const result=[];let changed=false;const find=this.db.prepare('SELECT id,name FROM tags WHERE name_key=?'),insert=this.db.prepare('INSERT INTO tags(id,name,name_key) VALUES(?,?,?)');
   for(const [key,name] of unique){const old=find.get(key);if(old){result.push(old);continue;}const tag={id:id(),name};insert.run(tag.id,tag.name,key);result.push(tag);changed=true;}
   if(changed)this.touchRevision();return result;
  });
 }
 renameTag(tagId,value){
  const name=normalizeName(value,MAX_TAG_NAME,'тега'),key=nameKey(name);
  return this.transaction(()=>{
   if(!this.hasTag(tagId))throw new Error('Тег не найден');
   const duplicate=this.db.prepare('SELECT id FROM tags WHERE name_key=?').get(key);
   if(duplicate&&duplicate.id!==tagId)throw new Error('Тег с таким названием уже существует');
   this.db.prepare('UPDATE tags SET name=?,name_key=? WHERE id=?').run(name,key,tagId);
   this.touchRevision();return this.tagRows();
  });
 }
 deleteTag(tagId){
  return this.transaction(()=>{
   const result=this.db.prepare('DELETE FROM tags WHERE id=?').run(tagId);
   if(!result.changes)throw new Error('Тег не найден');
   this.touchRevision();return true;
  });
 }
 setNoteTags(noteId,tagIds){
  if(!Array.isArray(tagIds)||tagIds.length>MAX_TAGS_PER_NOTE||new Set(tagIds).size!==tagIds.length||tagIds.some(x=>typeof x!=='string'))throw new Error('Нельзя назначить больше 20 тегов');
  return this.transaction(()=>{
   if(!this.hasNote(noteId))throw new Error('Заметка не найдена');
   for(const tagId of tagIds)if(!this.hasTag(tagId))throw new Error('Тег не найден');
   const current=this.db.prepare('SELECT tag_id AS id FROM note_tags WHERE note_id=? ORDER BY tag_id').all(noteId).map(x=>x.id);
   const next=[...tagIds].sort();
   if(current.length===next.length&&current.every((tagId,index)=>tagId===next[index]))return current;
   this.db.prepare('DELETE FROM note_tags WHERE note_id=?').run(noteId);
   const insert=this.db.prepare('INSERT INTO note_tags(note_id,tag_id) VALUES(?,?)');
   for(const tagId of tagIds)insert.run(noteId,tagId);
   this.touchRevision();return [...tagIds];
  });
 }
 setSort(mode,direction){
  if(!SORT_MODES.has(mode)||!SORT_DIRECTIONS.has(direction))throw new Error('Некорректный режим сортировки');
  return this.transaction(()=>{
   this.db.prepare('UPDATE project_state SET sort_mode=?,sort_direction=? WHERE singleton=1').run(mode,direction);
   this.touchRevision();return {sortMode:mode,sortDirection:direction};
  });
 }
 moveNote(noteId,folderId){
  return this.transaction(()=>{
   const note=this.db.prepare('SELECT id,folder_id AS folderId,pin_order AS pinOrder FROM notes WHERE id=?').get(noteId);
   if(!note)throw new Error('Заметка не найдена');
   if(note.pinOrder!==null)throw new Error('Сначала открепите заметку');
   if(folderId!==null&&!this.hasFolder(folderId))throw new Error('Папка не найдена');
   if(note.folderId===folderId)return true;
   const order=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM notes WHERE folder_id IS ? AND pin_order IS NULL').get(folderId).n;
   this.db.prepare('UPDATE notes SET folder_id=?,sort_order=? WHERE id=?').run(folderId,order,noteId);
   this.touchRevision();return true;
  });
 }
 setPinned(noteId,pinned,locale='en'){
  if(typeof pinned!=='boolean')throw new Error('Некорректное состояние закрепления');
  return this.transaction(()=>{
   const note=this.db.prepare('SELECT folder_id AS folderId,pin_order AS pinOrder FROM notes WHERE id=?').get(noteId);
   if(!note)throw new Error('Заметка не найдена');
   if((note.pinOrder!==null)===pinned)return this.snapshot(locale);
   if(pinned){
    const order=this.db.prepare('SELECT COALESCE(MAX(pin_order),-1)+1 AS n FROM notes WHERE pin_order IS NOT NULL').get().n;
    this.db.prepare('UPDATE notes SET pin_order=? WHERE id=?').run(order,noteId);
   }else{
    this.db.prepare('UPDATE notes SET sort_order=sort_order+1 WHERE folder_id IS ? AND pin_order IS NULL').run(note.folderId);
    this.db.prepare('UPDATE notes SET pin_order=NULL,sort_order=0 WHERE id=?').run(noteId);
   }
   this.touchRevision();return this.snapshot(locale);
  });
 }
 reorderPinned(ids){
  if(!Array.isArray(ids))throw new Error('Некорректный порядок закреплённых заметок');
  return this.transaction(()=>{
   const current=this.db.prepare('SELECT id FROM notes WHERE pin_order IS NOT NULL ORDER BY pin_order,id').all().map(x=>x.id),known=new Set(current);
   if(ids.length!==current.length||new Set(ids).size!==ids.length||!ids.every(x=>known.has(x)))throw new Error('Некорректный порядок закреплённых заметок');
   const offset=current.length+this.db.prepare('SELECT COALESCE(MAX(pin_order),0) AS n FROM notes').get().n+1;
   const shift=this.db.prepare('UPDATE notes SET pin_order=pin_order+? WHERE pin_order IS NOT NULL');shift.run(offset);
   const update=this.db.prepare('UPDATE notes SET pin_order=? WHERE id=?');
   ids.forEach((noteId,index)=>update.run(index,noteId));
   this.touchRevision();return true;
  });
 }
 reorder(ids){
  if(!Array.isArray(ids))throw new Error('Некорректный порядок заметок');
  return this.transaction(()=>{
   const state=this.db.prepare('SELECT sort_mode AS sortMode,sort_direction AS sortDirection FROM project_state WHERE singleton=1').get();
   const notes=this.db.prepare('SELECT id,title,folder_id AS folderId,pin_order AS pinOrder,sort_order AS sortOrder,created_at AS createdAt,updated_at AS updatedAt FROM notes').all();
   const current=this.sortNotes(notes,this.folderRows(),state,'en'),known=new Map(current.map(note=>[note.id,note]));
   if(ids.length!==current.length||new Set(ids).size!==ids.length||!ids.every(noteId=>known.has(noteId)))throw new Error('Некорректный порядок заметок');
   const group=note=>note.pinOrder!==null?'pinned':(note.folderId===null?'root':'folder:'+note.folderId);
   const collapse=sequence=>sequence.filter((value,index)=>index===0||value!==sequence[index-1]);
   const currentGroups=collapse(current.map(group)),nextGroups=collapse(ids.map(noteId=>group(known.get(noteId))));
   if(JSON.stringify(currentGroups)!==JSON.stringify(nextGroups))throw new Error('Перемещение между папками выполняется отдельно');
   const currentPinned=current.filter(note=>note.pinOrder!==null).map(note=>note.id);
   const nextPinned=ids.filter(noteId=>known.get(noteId).pinOrder!==null);
   const pinnedChanged=JSON.stringify(currentPinned)!==JSON.stringify(nextPinned);
   const folderIds=[...new Set(current.filter(note=>note.pinOrder===null).map(note=>note.folderId))];
   const groups=[];
   for(const folderId of folderIds){
    const before=current.filter(note=>note.pinOrder===null&&note.folderId===folderId).map(note=>note.id);
    const after=ids.filter(noteId=>known.get(noteId).pinOrder===null&&known.get(noteId).folderId===folderId);
    if(JSON.stringify(before)!==JSON.stringify(after))groups.push({folderId,ids:after});
   }
   if(groups.length&&state.sortMode!=='manual')throw new Error('Ручная сортировка отключена в автоматическом режиме');
   if(pinnedChanged){
    const offset=currentPinned.length+this.db.prepare('SELECT COALESCE(MAX(pin_order),0) AS n FROM notes').get().n+1;
    this.db.prepare('UPDATE notes SET pin_order=pin_order+? WHERE pin_order IS NOT NULL').run(offset);
    const update=this.db.prepare('UPDATE notes SET pin_order=? WHERE id=?');
    nextPinned.forEach((noteId,index)=>update.run(index,noteId));
   }
   for(const item of groups){
    const update=this.db.prepare('UPDATE notes SET sort_order=? WHERE id=?');
    item.ids.forEach((noteId,index)=>update.run(index,noteId));
   }
   if(pinnedChanged||groups.length)this.touchRevision();
   return true;
  });
 }
 reorderNotes(ids,folderId=null){
  if(!Array.isArray(ids))throw new Error('Некорректный порядок заметок');
  return this.transaction(()=>{
   const mode=this.db.prepare('SELECT sort_mode FROM project_state WHERE singleton=1').get().sort_mode;
   if(mode!=='manual')throw new Error('Ручная сортировка отключена в автоматическом режиме');
   const current=this.db.prepare('SELECT id FROM notes WHERE folder_id IS ? AND pin_order IS NULL ORDER BY sort_order,id').all(folderId).map(x=>x.id),known=new Set(current);
   if(ids.length!==current.length||new Set(ids).size!==ids.length||!ids.every(x=>known.has(x)))throw new Error('Некорректный порядок заметок');
   const update=this.db.prepare('UPDATE notes SET sort_order=? WHERE id=?');
   ids.forEach((noteId,index)=>update.run(index,noteId));
   this.touchRevision();return true;
  });
 }
 addNote(title='Без названия',folderId=null){
  const clean=title===''?'':typeof title==='string'?title.trim()||'Без названия':'Без названия';
  if(clean.length>MAX_TITLE)throw new Error('Название заметки слишком длинное');
  return this.transaction(()=>{
   if(folderId!==null&&!this.hasFolder(folderId))throw new Error('Папка не найдена');
   const order=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM notes WHERE folder_id IS ? AND pin_order IS NULL').get(folderId).n;
   const note={id:id(),title:clean,html:'<p></p>',folderId,sortOrder:order,pinned:false,pinOrder:null,readOnly:false,editGeneration:0,createdAt:Date.now(),updatedAt:Date.now(),tags:[]};
   this.db.prepare('INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at) VALUES(?,?,?,?,?,NULL,?,?)').run(note.id,note.title,note.html,folderId,order,note.createdAt,note.updatedAt);
   this.db.prepare('UPDATE project_state SET active_id=? WHERE singleton=1').run(note.id);
   this.touchRevision();return note;
  });
 }
 editableNote(noteId,editGeneration=0){
  const old=this.db.prepare('SELECT title,html,updated_at AS updatedAt,read_only AS readOnly,edit_generation AS editGeneration FROM notes WHERE id=?').get(noteId);
  if(!old)throw new Error('Заметка не найдена');
  if(old.readOnly)throw new Error('Заметка доступна только для чтения');
  if(old.editGeneration!==editGeneration)throw new Error('Режим редактирования заметки изменился');
  return old;
 }
 setNoteReadOnly(noteId,readOnly){
  if(typeof readOnly!=='boolean')throw new Error('Недопустимый запрос');
  return this.transaction(()=>{
   const note=this.db.prepare('SELECT read_only FROM notes WHERE id=?').get(noteId);
   if(!note)throw new Error('Заметка не найдена');
   if(!!note.read_only===readOnly)return;
   this.db.prepare('UPDATE notes SET read_only=?,edit_generation=edit_generation+1 WHERE id=?').run(readOnly?1:0,noteId);
   if(this.encrypted)this.removeProtectedRecovery(noteId);
   this.touchRevision();
  });
 }
 _updateNote({id:noteId,title,html,editGeneration}){
  if(!validNote({id:noteId,title,html,editGeneration}))throw new Error('Некорректные данные заметки');
  const old=this.editableNote(noteId,editGeneration);
  html=sanitizeHTML(html);
  if(html.length>MAX_HTML)throw new Error('Заметка слишком большая');
  const clean=title===''?'':title.trim()||'Без названия';
  if(old.title===clean&&old.html===html){if(this.encrypted)this.removeProtectedRecovery(noteId);return {id:noteId,title:clean,html,updatedAt:old.updatedAt};}
  const time=Math.max(Date.now(),old.updatedAt+1);
  this.db.prepare('UPDATE notes SET title=?,html=?,updated_at=? WHERE id=?').run(clean,html,time,noteId);
  if(this.encrypted)this.removeProtectedRecovery(noteId);this.touchRevision();return {id:noteId,title:clean,html,updatedAt:time};
 }
 duplicateNote(noteId,suffix=' — копия',locale='en'){
  return this.transaction(()=>{
   const source=this.db.prepare('SELECT * FROM notes WHERE id=?').get(noteId);
   if(!source)throw new Error('Заметка не найдена');
   const name=source.title|| (String(locale).startsWith('ru')?'Новая заметка':'New note');
   const clean=name.slice(0,Math.max(1,MAX_TITLE-suffix.length))+suffix;
   const order=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM notes WHERE folder_id IS ? AND pin_order IS NULL').get(source.folder_id).n;
   const copyId=id(),now=Date.now();
   this.db.prepare('INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at) VALUES(?,?,?,?,?,NULL,?,?)').run(copyId,clean,source.html,source.folder_id,order,now,now);
   this.db.prepare('INSERT INTO note_tags(note_id,tag_id) SELECT ?,tag_id FROM note_tags WHERE note_id=?').run(copyId,noteId);
   const links=this.db.prepare('SELECT blob_id,name FROM attachment_refs WHERE note_id=? ORDER BY rowid').all(noteId);
   const attach=this.db.prepare('INSERT INTO attachment_refs(id,note_id,blob_id,name) VALUES(?,?,?,?)');
   for(const link of links)attach.run(id(),copyId,link.blob_id,link.name);
   this.db.prepare('UPDATE project_state SET active_id=? WHERE singleton=1').run(copyId);
   this.touchRevision();return this.snapshot(locale);
  });
 }
 updateNote(note){return this.transaction(()=>this._updateNote(note));}
 updateNotes(notes){
  if(!noteBatch(notes))throw new Error('Слишком много данных для одной операции');
  return this.transaction(()=>notes.map(note=>this._updateNote(note)));
 }
 selectNote(noteId){
  return this.transaction(()=>{
   if(!this.hasNote(noteId))throw new Error('Заметка не найдена');
   const active=this.db.prepare('SELECT active_id FROM project_state WHERE singleton=1').get().active_id;
   if(active!==noteId){this.db.prepare('UPDATE project_state SET active_id=? WHERE singleton=1').run(noteId);this.touchRevision();}
   return true;
  });
 }
 _trashNote(note){
  if(note.read_only)throw new Error('Заметка доступна только для чтения');
  const tags=this.db.prepare('SELECT tag_id FROM note_tags WHERE note_id=? ORDER BY tag_id').all(note.id).map(x=>x.tag_id);
  const active=this.db.prepare('SELECT active_id FROM project_state WHERE singleton=1').get().active_id;
  if(active===note.id){
   const next=this.db.prepare('SELECT id FROM notes WHERE id<>? ORDER BY pin_order IS NULL,pin_order,folder_id,sort_order,id LIMIT 1').get(note.id);
   if(!next)throw new Error('Нельзя удалить последнюю заметку');
   this.db.prepare('UPDATE project_state SET active_id=? WHERE singleton=1').run(next.id);
  }
  this.db.prepare('UPDATE attachment_refs SET trash_id=note_id,note_id=NULL WHERE note_id=?').run(note.id);
  this.db.prepare('DELETE FROM notes WHERE id=?').run(note.id);
  this.db.prepare('INSERT INTO note_trash(id,title,html,original_folder_id,sort_order,created_at,updated_at,deleted_at,read_only,edit_generation) VALUES(?,?,?,?,?,?,?,?,?,?)').run(note.id,note.title,note.html,note.folder_id,note.sort_order,note.created_at,note.updated_at,Date.now(),note.read_only,note.edit_generation+1);
  const insert=this.db.prepare('INSERT INTO trash_note_tags(note_id,tag_id) VALUES(?,?)');
  for(const tagId of tags)insert.run(note.id,tagId);
  if(this.encrypted)this.removeProtectedRecovery(note.id);
 }
 trashNote(noteId,locale='en'){
  return this.transaction(()=>{
   const note=this.db.prepare('SELECT * FROM notes WHERE id=?').get(noteId);
   if(!note)throw new Error('Заметка не найдена');
   if(note.pin_order!==null)throw new Error('Сначала открепите заметку');
   if(this.db.prepare('SELECT count(*) AS n FROM notes').get().n<=1)throw new Error('Нельзя удалить последнюю заметку');
   this._trashNote(note);this.touchRevision();return this.snapshot(locale);
  });
 }
 deleteFolder(folderId,locale='en'){
  return this.transaction(()=>{
   const folder=this.db.prepare('SELECT * FROM folders WHERE id=?').get(folderId);
   if(!folder)throw new Error('Папка не найдена');
   const notes=this.db.prepare('SELECT * FROM notes WHERE folder_id=? ORDER BY sort_order,id').all(folderId);
   if(notes.some(note=>note.pin_order!==null))throw new Error('Сначала открепите закреплённые заметки из папки');
   const total=this.db.prepare('SELECT count(*) AS n FROM notes').get().n;
   if(notes.length&&notes.length>=total)throw new Error('Нельзя удалить папку со всеми оставшимися заметками проекта');
   for(const note of notes)this._trashNote(note);
   this.db.prepare('DELETE FROM folders WHERE id=?').run(folderId);
   this.touchRevision();return this.snapshot(locale);
  });
 }
 restoreTrash(noteId,locale='en'){
  return this.transaction(()=>{
   const note=this.db.prepare('SELECT * FROM note_trash WHERE id=?').get(noteId);
   if(!note)throw new Error('Заметка не найдена в корзине');
   if(this.hasNote(noteId))throw new Error('Заметка с таким ID уже существует');
   const folderId=note.original_folder_id&&this.hasFolder(note.original_folder_id)?note.original_folder_id:null;
   const order=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM notes WHERE folder_id IS ? AND pin_order IS NULL').get(folderId).n;
   const tagIds=this.db.prepare('SELECT tag_id FROM trash_note_tags WHERE note_id=? ORDER BY tag_id').all(noteId).map(x=>x.tag_id);
   this.db.prepare('UPDATE attachment_refs SET note_id=trash_id,trash_id=NULL WHERE trash_id=?').run(noteId);
   this.db.prepare('DELETE FROM note_trash WHERE id=?').run(noteId);
   this.db.prepare('INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at,read_only,edit_generation) VALUES(?,?,?,?,?,NULL,?,?,?,?)').run(note.id,note.title,note.html,folderId,order,note.created_at,note.updated_at,note.read_only,note.edit_generation);
   const insert=this.db.prepare('INSERT INTO note_tags(note_id,tag_id) VALUES(?,?)');
   for(const tagId of tagIds)if(this.hasTag(tagId))insert.run(noteId,tagId);
   this.db.prepare('UPDATE project_state SET active_id=? WHERE singleton=1').run(noteId);
   if(this.encrypted)this.removeProtectedRecovery(noteId);
   this.touchRevision();return this.snapshot(locale);
  });
 }
 listTrash(){
  const notes=this.db.prepare('SELECT id,title,original_folder_id AS originalFolderId,deleted_at AS deletedAt FROM note_trash ORDER BY deleted_at DESC,id').all();
  if(!notes.length)return [];
  const tags=new Map();
  for(const {note_id,tag_id} of this.db.prepare('SELECT note_id,tag_id FROM trash_note_tags ORDER BY note_id,tag_id').all()){
   if(!tags.has(note_id))tags.set(note_id,[]);
   tags.get(note_id).push(tag_id);
  }
  return notes.map(note=>({...note,tags:tags.get(note.id)||[]}));
 }
 purgeTrash(noteId=null){
  return this.transaction(()=>{
   if(noteId===null)this.db.exec('DELETE FROM attachment_refs WHERE trash_id IS NOT NULL');
   else this.db.prepare('DELETE FROM attachment_refs WHERE trash_id=?').run(noteId);
   if(noteId===null)this.db.exec('DELETE FROM note_trash');
   else{const result=this.db.prepare('DELETE FROM note_trash WHERE id=?').run(noteId);if(!result.changes)throw new Error('Заметка не найдена в корзине');}
   attachments.dropUnused(this.db);this.touchRevision();
   this.touchRevision();return true;
  });
 }
 saveProtectedRecovery(note){
  if(!this.encrypted||!validNote(note))throw new Error('Некорректный восстановительный черновик');
  const base=this.editableNote(note.id,note.editGeneration);
  this.db.exec(RECOVERY_SCHEMA);
  this.db.prepare('INSERT INTO protected_recovery VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,html=excluded.html,updated_at=excluded.updated_at,base_updated_at=excluded.base_updated_at,generation=excluded.generation').run(note.id,note.title,sanitizeHTML(note.html),Date.now(),base.updatedAt,base.editGeneration);
 }
 hasProtectedRecovery(){return !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='protected_recovery'").get();}
 removeProtectedRecovery(noteId){if(this.hasProtectedRecovery())this.db.prepare('DELETE FROM protected_recovery WHERE id=?').run(noteId);}
 restoreProtectedRecovery(){
  if(!this.encrypted||!this.hasProtectedRecovery())return 0;
  return this.transaction(()=>{
   let count=0;
   for(const note of this.db.prepare('SELECT * FROM protected_recovery').all()){
    const base=this.db.prepare('SELECT updated_at,read_only,edit_generation FROM notes WHERE id=?').get(note.id);
    const current=base&&note.generation===base.edit_generation&&(note.base_updated_at===null?note.updated_at>=base.updated_at:note.base_updated_at===base.updated_at);
    if(current&&!base.read_only&&validNote(note)){this._updateNote({...note,editGeneration:note.generation});count++;}
   }
   this.db.exec('DELETE FROM protected_recovery');return count;
  });
 }

 importTxtBatch(entries){
  if(!Array.isArray(entries)||entries.length<1||entries.length>25)throw Error('Invalid import batch');
  return this.transaction(()=>{
   const folders=new Map(this.db.prepare('SELECT id,name_key FROM folders').all().map(f=>[f.name_key,f.id]));
   const ranks=new Map();const insert=this.db.prepare('INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at) VALUES(?,?,?,?,?,NULL,?,?)');
   for(const entry of entries){
    if(typeof entry.title!=='string'||!entry.title.trim()||entry.title.length>MAX_TITLE||typeof entry.html!=='string'||entry.html.length>MAX_HTML)throw Error('Invalid TXT note');
    const html=sanitizeHTML(entry.html);if(html.length>MAX_HTML)throw Error('HTML limit');
    let folderId=entry.folderId??null;
    if(entry.folderName){
     const name=normalizeName(entry.folderName,MAX_FOLDER_NAME,'папки'),key=nameKey(name);
     folderId=folders.get(key);
     if(!folderId){folderId=id();const order=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM folders').get().n;this.db.prepare('INSERT INTO folders(id,name,name_key,sort_order,expanded) VALUES(?,?,?,?,1)').run(folderId,name,key,order);folders.set(key,folderId);}
    }
    if(!this.hasFolder(folderId))throw Error('Folder not found');
    let rank=ranks.get(folderId);if(rank===undefined)rank=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM notes WHERE folder_id IS ? AND pin_order IS NULL').get(folderId).n;
    const now=Date.now();insert.run(id(),entry.title,html,folderId,rank,now,now);ranks.set(folderId,rank+1);
   }
   this.touchRevision();return entries.length;
  });
 }
 captureDraft(){return this.db.prepare('SELECT request_id AS requestId,revision,title,body FROM capture_drafts ORDER BY updated_at DESC,request_id LIMIT 1').get()||null;}
 captureHasData(){return !!this.db.prepare('SELECT 1 FROM capture_drafts LIMIT 1').get();}
 _captureValidate(d){if(!d||typeof d.requestId!=='string'||!/^[0-9a-f-]{36}$/i.test(d.requestId)||!Number.isSafeInteger(d.revision)||d.revision<1||typeof d.title!=='string'||d.title.length>MAX_TITLE||typeof d.body!=='string'||d.body.length>1000000||d.body.includes('\u0000'))throw Error('Invalid capture draft');}
 _captureDraft(d){
  this._captureValidate(d);
  const receipt=this.db.prepare('SELECT revision,note_id AS noteId FROM capture_receipts WHERE request_id=?').get(d.requestId);
  if(receipt){if(receipt.revision!==d.revision)throw Error('Capture revision conflict');return receipt;}
  const previous=this.db.prepare('SELECT revision,title,body FROM capture_drafts WHERE request_id=?').get(d.requestId);
  if(previous&&(d.revision<previous.revision||d.revision===previous.revision&&(d.title!==previous.title||d.body!==previous.body)))throw Error('Stale capture draft');
  if(!previous||d.revision!==previous.revision){this.db.prepare('INSERT INTO capture_drafts VALUES(?,?,?,?,?) ON CONFLICT(request_id) DO UPDATE SET revision=excluded.revision,title=excluded.title,body=excluded.body,updated_at=excluded.updated_at').run(d.requestId,d.revision,d.title,d.body,Date.now());this.touchRevision();}
  return null;
 }
 saveCaptureDraft(d){return this.transaction(()=>this._captureDraft(d));}
 commitCapture(d,inboxName='Inbox',untitled='Untitled'){
  this._captureValidate(d);
  // Recovery is committed first: a failed note/folder insertion must not lose the draft.
  const prior=this.saveCaptureDraft(d);if(prior)return prior.noteId;
  if(!d.title.trim()&&!d.body.trim())throw Error('Empty capture');
  const html=sanitizeHTML(d.body.replace(/\r\n?/g,'\n').split('\n').map(line=>'<p>'+require('./content-policy').escapeText(line)+'</p>').join(''));
  if(html.length>MAX_HTML)throw Error('Capture is too large');
  return this.transaction(()=>{
   const receipt=this.db.prepare('SELECT revision,note_id AS noteId FROM capture_receipts WHERE request_id=?').get(d.requestId);if(receipt){if(receipt.revision!==d.revision)throw Error('Capture revision conflict');return receipt.noteId;}
   let folderId=this.db.prepare('SELECT inbox_folder_id AS id FROM project_state WHERE singleton=1').get().id;
   if(!folderId){
    const name=normalizeName(inboxName,MAX_FOLDER_NAME,'папки'),key=nameKey(name);
    const keys=[...new Set([key,nameKey('Inbox'),nameKey('Входящие')])];
    const matches=this.db.prepare('SELECT id FROM folders WHERE name_key IN ('+keys.map(()=>'?').join(',')+')').all(...keys);
    if(matches.length>1)throw Error('Multiple Inbox folders; rename one before saving Quick Capture');
    folderId=matches[0]?.id;
    if(!folderId){folderId=id();const order=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM folders').get().n;this.db.prepare('INSERT INTO folders(id,name,name_key,sort_order,expanded) VALUES(?,?,?,?,1)').run(folderId,name,key,order);}
    this.db.prepare('UPDATE project_state SET inbox_folder_id=? WHERE singleton=1').run(folderId);
   }
   const noteId=id(),now=Date.now(),rank=this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM notes WHERE folder_id=? AND pin_order IS NULL').get(folderId).n;
   this.db.prepare('INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at) VALUES(?,?,?,?,?,NULL,?,?)').run(noteId,d.title.trim()||untitled,html,folderId,rank,now,now);
   this.db.prepare('INSERT INTO capture_receipts VALUES(?,?,?,?)').run(d.requestId,d.revision,noteId,now);
   this.db.prepare('DELETE FROM capture_drafts WHERE request_id=?').run(d.requestId);this.touchRevision();return noteId;
  });
 }
 discardCapture(requestId){return this.transaction(()=>{const result=this.db.prepare('DELETE FROM capture_drafts WHERE request_id=?').run(requestId);if(result.changes)this.touchRevision();return true;});}

 makeCopy(tmp,password=this.password,checkpoint=()=>{}){
  if(fs.existsSync(tmp))throw new Error('Файл проекта уже существует');
  const source=this.snapshot();
  const meta=this.db.prepare('SELECT key,value FROM project_meta ORDER BY key').all();
  const noteTags=this.db.prepare('SELECT note_id,tag_id FROM note_tags ORDER BY note_id,tag_id').all();
  const legacy=this.schemaVersion===LEGACY_USER_VERSION;
  const trash=this.db.prepare('SELECT * FROM note_trash ORDER BY id').all().map(row=>legacy?{...row,read_only:0,edit_generation:0}:row);
  const trashTags=this.db.prepare('SELECT note_id,tag_id FROM trash_note_tags ORDER BY note_id,tag_id').all();
  const captureDrafts=this.db.prepare('SELECT * FROM capture_drafts ORDER BY request_id').all(),captureReceipts=this.db.prepare('SELECT * FROM capture_receipts ORDER BY request_id').all();
  const hasRecovery=this.hasProtectedRecovery();
  const recoveryRows=hasRecovery?this.db.prepare('SELECT * FROM protected_recovery ORDER BY id').all().map(row=>legacy?{...row,base_updated_at:null,generation:0}:row):[];
  const first=source.notes[0];
  let target=null,check=null;
  try{
   initializeProject(tmp,{password,initialNote:{id:first.id,title:first.title,html:first.html,createdAt:first.createdAt,updatedAt:first.updatedAt},projectId:source.projectId});
   target=new ProjectStoreV3(tmp,password);
   target.transaction(()=>{
    for(const folder of source.folders)target.db.prepare('INSERT INTO folders(id,name,name_key,sort_order,expanded) VALUES(?,?,?,?,?)').run(folder.id,folder.name,nameKey(folder.name),folder.sortOrder,folder.expanded?1:0);
    for(const tag of source.tags)target.db.prepare('INSERT INTO tags(id,name,name_key) VALUES(?,?,?)').run(tag.id,tag.name,nameKey(tag.name));
    const firstRow=source.notes.find(n=>n.id===first.id);
    target.db.prepare('UPDATE notes SET folder_id=?,sort_order=?,pin_order=?,created_at=?,updated_at=?,read_only=?,edit_generation=? WHERE id=?').run(firstRow.folderId,firstRow.sortOrder,firstRow.pinOrder,firstRow.createdAt,firstRow.updatedAt,Number(firstRow.readOnly),firstRow.editGeneration,firstRow.id);
    const add=target.db.prepare('INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at,read_only,edit_generation) VALUES(?,?,?,?,?,?,?,?,?,?)');
    for(const note of source.notes)if(note.id!==first.id)add.run(note.id,note.title,note.html,note.folderId,note.sortOrder,note.pinOrder,note.createdAt,note.updatedAt,Number(note.readOnly),note.editGeneration);
    const addLink=target.db.prepare('INSERT INTO note_tags(note_id,tag_id) VALUES(?,?)');
    for(const link of noteTags)addLink.run(link.note_id,link.tag_id);
    const addTrash=target.db.prepare('INSERT INTO note_trash(id,title,html,original_folder_id,sort_order,created_at,updated_at,deleted_at,read_only,edit_generation) VALUES(?,?,?,?,?,?,?,?,?,?)');
    for(const row of trash)addTrash.run(row.id,row.title,row.html,row.original_folder_id,row.sort_order,row.created_at,row.updated_at,row.deleted_at,row.read_only,row.edit_generation);
    const addTrashLink=target.db.prepare('INSERT INTO trash_note_tags(note_id,tag_id) VALUES(?,?)');
    for(const link of trashTags)addTrashLink.run(link.note_id,link.tag_id);
    target.db.prepare('UPDATE project_state SET active_id=?,sort_mode=?,sort_direction=?,inbox_folder_id=?,revision=? WHERE singleton=1').run(source.activeId,source.sortMode,source.sortDirection,this.db.prepare('SELECT inbox_folder_id FROM project_state WHERE singleton=1').get().inbox_folder_id,source.revision);
    for(const row of meta)if(row.key!=='format')target.setMeta(row.key,row.value);
    for(const row of captureDrafts)target.db.prepare('INSERT INTO capture_drafts VALUES(?,?,?,?,?)').run(row.request_id,row.revision,row.title,row.body,row.updated_at);
    for(const row of captureReceipts)target.db.prepare('INSERT INTO capture_receipts VALUES(?,?,?,?)').run(row.request_id,row.revision,row.note_id,row.committed_at);
    if(hasRecovery){
     target.db.exec(RECOVERY_SCHEMA);
     const insert=target.db.prepare('INSERT INTO protected_recovery VALUES(?,?,?,?,?,?)');
     for(const row of recoveryRows)insert.run(row.id,row.title,row.html,row.updated_at,row.base_updated_at,row.generation);
    }
    checkpoint();
    if(this.schemaVersion===USER_VERSION)attachments.copy(this.db,target.db,checkpoint);
   });
   if(target.db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw new Error('Проверка копии не пройдена');
   if(password&&target.db.prepare('PRAGMA cipher_integrity_check').all().some(row=>Object.values(row).some(value=>value!=='ok')))throw new Error('Проверка копии не пройдена');
   target.close();target=null;
   check=new ProjectStoreV3(tmp,password);
   const expected=JSON.stringify({projectId:source.projectId,folders:source.folders,tags:source.tags,notes:source.notes,activeId:source.activeId,sortMode:source.sortMode,sortDirection:source.sortDirection,revision:source.revision});
   const actual=check.snapshot();
   const received=JSON.stringify({projectId:actual.projectId,folders:actual.folders,tags:actual.tags,notes:actual.notes,activeId:actual.activeId,sortMode:actual.sortMode,sortDirection:actual.sortDirection,revision:actual.revision});
   if(expected!==received||JSON.stringify(check.listTrash())!==JSON.stringify(this.listTrash()))throw new Error('Логическая проверка копии не пройдена');
   if(JSON.stringify(check.db.prepare('SELECT key,value FROM project_meta ORDER BY key').all())!==JSON.stringify(meta)||
      check.db.prepare('SELECT inbox_folder_id FROM project_state WHERE singleton=1').get().inbox_folder_id!==this.db.prepare('SELECT inbox_folder_id FROM project_state WHERE singleton=1').get().inbox_folder_id)throw new Error('Project metadata copy verification failed');
   if(JSON.stringify(check.db.prepare('SELECT * FROM note_trash ORDER BY id').all())!==JSON.stringify(trash)||JSON.stringify(check.db.prepare('SELECT * FROM trash_note_tags ORDER BY note_id,tag_id').all())!==JSON.stringify(trashTags))throw new Error('Логическая проверка корзины не пройдена');
   if(JSON.stringify(check.db.prepare('SELECT * FROM capture_drafts ORDER BY request_id').all())!==JSON.stringify(captureDrafts)||JSON.stringify(check.db.prepare('SELECT * FROM capture_receipts ORDER BY request_id').all())!==JSON.stringify(captureReceipts))throw new Error('Capture copy verification failed');
   if(hasRecovery&&JSON.stringify(check.db.prepare('SELECT * FROM protected_recovery ORDER BY id').all())!==JSON.stringify(recoveryRows))throw new Error('Логическая проверка recovery не пройдена');
   if(this.schemaVersion===USER_VERSION)attachments.verifyCopy(this.db,check.db,checkpoint);
  }finally{check?.close();target?.close();}
 }
 copyTo(file,{overwrite=false,password=this.password}={}){
  if(sameFile(this.path,file))throw new Error('Выберите другое имя файла');
  if(fs.existsSync(file)&&!overwrite)throw new Error('Файл проекта уже существует');
  const expected=overwrite?assertReplaceable(file):null;
  withProjectTemp(file,tmp=>{this.makeCopy(tmp,password);publishCopy(tmp,file,expected);});
 }
 migrateTo(file,restorePlain){
  if(this.schemaVersion===USER_VERSION||sameFile(this.path,file)||fs.existsSync(file))throw new Error('Выберите другое имя файла');
  withProjectTemp(file,tmp=>{
   this.makeCopy(tmp);
   if(!this.encrypted){
    const copy=new ProjectStoreV3(tmp);
    try{restorePlain(copy);}finally{copy.close();}
   }
   publishCopy(tmp,file);
  });
 }
}
module.exports={ProjectStoreV3,newProjectV3,FORMAT_V3,USER_VERSION,normalizeName,nameKey,MAX_FOLDERS,MAX_FOLDER_NAME,MAX_TAG_NAME,MAX_TAGS_PER_NOTE};

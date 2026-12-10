export interface NotePayload { id: string; title: string; html: string; editGeneration?: number; }
export interface Note extends NotePayload { sortOrder: number; updatedAt: number; readOnly?: boolean; pinned?:boolean; folderId?:string|null; pinOrder?:number|null; createdAt?:number|null; tags?:string[]; }
export interface Project { path: string; name: string; notes: Note[]; activeId: string | null; isDraft?: boolean; encrypted?: boolean; locked?: boolean; }

export interface Folder { id:string; name:string; sortOrder:number; expanded:boolean; }
export interface Tag { id:string; name:string; }
export type SortMode='manual'|'title'|'created'|'updated';
export type SortDirection='asc'|'desc';
export interface V3Project extends Project { formatVersion:3; projectId:string; revision:number; folders:Folder[]; tags:Tag[]; sortMode:SortMode; sortDirection:SortDirection; }

export interface Settings { language: 'en'|'ru'; minimizeToTray: boolean; editorFont: string; fontSize: number; titleSize: number; lineHeight: number; autosaveMs: number; restoreLastProject: boolean; sidebarWidth: number; formatToolbarEnabled: boolean; saveIndicatorsEnabled: boolean; spellcheckEnabled: boolean; showNoteTitle:boolean; showFolderCounts:boolean; attachmentButton:boolean; theme:'dark'|'light'; wordCount:boolean; autoLink:boolean; idleLock:boolean; idleMinutes:number; lockScreen:boolean; showShortcut:boolean; showAccelerator:string; captureShortcut:boolean; captureAccelerator:string; backupEnabled:boolean; backupHours:number; backupRetention:number; backupChangedOnly:boolean; updateMode:'off'|'launch'|'daily'; }
export type SettingsPatch=Partial<Settings>;
export interface PasswordRequest { passwordRequired: true; token:string; name:string; }
export interface Bootstrap { pendingOpen?: PasswordRequest|null; project: Project; sidebarCollapsed: boolean; recent: string[]; settings: Settings; version?: string; openError?: string|null; }
export interface RecoveryDraft extends NotePayload { updatedAt: number; baseUpdatedAt?: number; }
export interface AttachmentTarget { project:string; session:string; note:string; }
export interface AttachmentFileTarget extends AttachmentTarget { file:string; confirmPlaintext?:boolean; }
export interface AttachmentMetadata { id:string; name:string; size:number; }
export interface AttachmentList { files:AttachmentMetadata[]; used:number; quota:number; }
export interface AttachmentBatch extends AttachmentList { result:Array<{name:string; added:boolean; message:string}>; cancelled:boolean; }
export interface OptimizationResult { released:number; beforeFree:number; afterFree:number; }
export interface DesktopAPI {
 isDesktop: true; bootstrap(): Promise<Bootstrap>; updateSettings(s:SettingsPatch):Promise<Settings>;
 saveRecoveryDraft(n:NotePayload):Promise<boolean>; updateNote(n:NotePayload):Promise<NotePayload & {updatedAt:number}>; updateNotes(notes:NotePayload[]):Promise<Array<NotePayload & {updatedAt:number}>>;
 createProject():Promise<Project|null>; onDraftDecision(fn:(request:{token:string})=>void):void; respondDraft(request:{token:string;choice:'save'|'discard'|'cancel'}):Promise<boolean>; openProject():Promise<Project|PasswordRequest|null>; openRecent(p:string):Promise<Project|PasswordRequest|null>; openExternal():Promise<Project|PasswordRequest|null>;
 selectNote(id:string):Promise<boolean>; reorderNotes(ids:string[]):Promise<boolean>;
 createNote(folderId?:string|null):Promise<Note>; deleteNote(id:string):Promise<Project>; duplicateNote(id:string):Promise<Project>; setNotePinned(id:string,pinned:boolean):Promise<Project>;
 setNoteReadOnly(id:string,readOnly:boolean):Promise<V3Project>;
 listAttachments(target:AttachmentTarget):Promise<AttachmentList>;
 addAttachments(target:AttachmentTarget,files?:File[]):Promise<AttachmentBatch|null>;
 openAttachment(target:AttachmentFileTarget):Promise<boolean|null>;
 saveAttachment(target:AttachmentFileTarget):Promise<boolean|null>;
 removeAttachment(target:AttachmentFileTarget):Promise<AttachmentList>;
 cancelAttachment():Promise<boolean>; optimizeProject():Promise<OptimizationResult>;

 createFolder(name:string):Promise<V3Project>; renameFolder(id:string,name:string):Promise<V3Project>; deleteFolder(id:string):Promise<V3Project>;
 setFolderExpanded(id:string,expanded:boolean):Promise<V3Project>; reorderFolders(ids:string[]):Promise<V3Project>;
 createTag(name:string):Promise<V3Project>; createTags(names:string[]):Promise<{project:V3Project;tags:Tag[]}>; renameTag(id:string,name:string):Promise<V3Project>; deleteTag(id:string):Promise<V3Project>;
 setNoteTags(id:string,tagIds:string[]):Promise<V3Project>; moveNote(id:string,folderId:string|null):Promise<V3Project>;
 importTxt(options:{mode:'files'|'folder';encoding:'auto'|'windows-1251';folderId:string|null}):Promise<{token:string;count:number;bytes:number;skipped:number}|null>; commitImport(token:string):Promise<{project:V3Project|null;imported:number;failed:number;skipped:number;cancelled:boolean}>; cancelImport():Promise<boolean>;
 setSort(mode:SortMode,direction:SortDirection):Promise<V3Project>; reorderPinned(ids:string[]):Promise<V3Project>;
 restoreTrash(id:string):Promise<Project>; purgeTrash(id:string|null):Promise<boolean>;
 alwaysOnTop(v:boolean):Promise<boolean>; setSidebarCollapsed(v:boolean):Promise<boolean>;
 exportNote(id:string,format:'txt'|'html'|'md',confirmPlaintext?:boolean):Promise<string|null>;
 unlockProject(request:{token:string;password:string}):Promise<Project|null>; cancelUnlock(token:string):Promise<boolean>;
 protectProject(password:string):Promise<Project>; changePassword(request:{current:string;password:string}):Promise<Project>; removeProtection(password:string):Promise<Project>; lockProject():Promise<{project:Project;request:PasswordRequest}>;
}

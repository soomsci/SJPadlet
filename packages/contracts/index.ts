import { z } from 'zod';
export type Role = 'admin' | 'teacher' | 'student' | 'anonymous';
export interface Principal { id:string; role:Role; display_name:string; email:string|null; disabled_at:string|null; provider_subject:string|null; created_at:string; }
export type BoardFormat = 'wall'|'grid'|'columns'|'timeline'|'table';
export type BoardState = 'draft'|'open'|'closed'|'archived';
export interface Board { id:string; owner_id:string; title:string; description:string; format:BoardFormat; state:BoardState; participation_mode:'both'|'login'; moderation:boolean; allow_comments:boolean; allow_reactions:boolean; anonymous_display:boolean; color:string; column_width?:number; font_scale?:'small'|'normal'|'large'; card_density?:'comfortable'|'compact'; background_style?:'solid'|'gradient'|'paper'; version:number; deleted_at:string|null; created_at:string; updated_at:string; }
export interface AdminBoard extends Pick<Board,'id'|'owner_id'|'title'|'format'|'state'|'version'|'deleted_at'|'updated_at'> { owner_name:string; owner_email:string|null; owner_disabled_at:string|null; post_count:number; pending_count:number; }
export interface AdminBoardList { boards:AdminBoard[]; next_cursor:string|null; }
export interface Section { id:string; board_id:string; title:string; rank:number; deleted_at?:string|null; }
export type PostStatus = 'pending'|'published'|'rejected'|'hidden'|'deleted';
export interface Post { id:string; board_id:string; section_id:string|null; author_id:string; title:string; body:string; link:string|null; status:PostStatus; color:string; rank:number; version:number; created_at:string; updated_at:string; }
export interface Comment { id:string; post_id:string; author_id:string; body:string; created_at:string; }
export interface Attachment {id:string;board_id:string;post_id:string|null;uploader_id:string;name:string;mime:string;bytes:number;storage_key:string;status:'quarantined'|'ready'|'rejected';created_at:string;}
export interface Share {id:string;board_id:string;target_type:ShareTargetType;target_id:string;scope:'read'|'write';token_hash:string;code_hash:string;expires_at:string;revoked_at:string|null;version:number;created_at:string;}
export interface Participation {id:string;principal_id:string;board_id:string;share_id:string;share_version:number;blocked_at:string|null;created_at:string;}
export interface PostView extends Omit<Post,'author_id'|'filter_reason'> { author_name:string; is_mine:boolean; can_edit:boolean; likes:number; liked:boolean; comments: {id:string;body:string;author_name:string;is_mine:boolean;created_at:string}[]; attachments:{id:string;name:string;mime:string;bytes:number;status:Attachment['status']}[]; }
export interface BoardView {board:Board;sections:Section[];deleted_sections?:Section[];posts:PostView[];can_manage:boolean;can_write:boolean;submission_only:boolean;principal:Pick<Principal,'id'|'role'|'display_name'>;}
export interface PostDraft {id:string;board_id:string;principal_id:string;edit_post_id:string|null;edit_post_version:number|null;section_id:string|null;title:string;body:string;link:string;color:string;attachment_ids:string[];version:number;created_at:string;updated_at:string;}
export interface TeacherAdmission {email:string;enabled:boolean;created_by:string;created_at:string;}
export interface OperationRun {id:string;kind:'backup'|'cleanup'|'restore';status:'running'|'completed'|'failed';storage_key:string|null;bytes:number;message:string;created_at:string;completed_at:string|null;}
export type MemberRole = 'editor'|'reader';
export interface BoardMembers {owner:{id:string;display_name:string;email:string|null};members:{principal_id:string;display_name:string;email:string|null;role:MemberRole}[];invites:{email:string;role:MemberRole;created_at:string}[];can_edit_members:boolean;}
export interface BoardActivity {id:string;action:string;target_id:string;actor_name:string;created_at:string;}
export interface ShareResult {id:string;url:string;code:string;expires_at:string;target_type:Share['target_type'];target_id:string;}
export const boardInput = z.object({
  title:z.string().trim().min(1).max(200).optional(), description:z.string().max(5000).optional(),
  format:z.enum(['wall','grid','columns','timeline','table']).optional(),
  template:z.enum(['blank','debate','groups','check-in','questions','kwl','reflection']).optional(),
  color:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#e9eee7'), participation_mode:z.enum(['both','login']).default('both'),
  moderation:z.boolean().optional(), allow_comments:z.boolean().optional(), allow_reactions:z.boolean().default(true),
  reaction_mode:z.enum(['like','vote','star','grade']).optional(), word_filter:z.boolean().default(true), anonymous_display:z.boolean().default(true),
}).refine(data => Boolean(data.title || data.template), '게시판 이름을 입력해주세요.').transform(data => {
  const template = BOARD_TEMPLATES.find(item => item.id === data.template) ?? BOARD_TEMPLATES[0];
  return { ...data, title:data.title ?? template.title, description:data.description ?? template.description, format:data.format ?? template.format,
    moderation:data.moderation ?? template.moderation, allow_comments:data.allow_comments ?? template.allow_comments, reaction_mode:data.reaction_mode ?? template.reaction_mode };
});
export const postInput=z.object({title:z.string().trim().max(200).default(''),body:z.string().max(10000).default(''),section_id:z.string().nullable().optional(),link:z.union([z.url().refine(v=>/^https?:\/\//.test(v)),z.literal('')]).optional(),color:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),attachment_ids:z.array(z.string()).max(5).default([]),draft_id:z.uuid().optional(),draft_version:z.number().int().positive().optional()}).refine(v=>Boolean(v.draft_id)===(v.draft_version!==undefined),'초안과 버전을 함께 전달해주세요.');
export const shareInput=z.object({board_id:z.string(),target_type:z.enum(['board','post','section','submission','group']),target_id:z.string(),scope:z.enum(['read','write']).default('write'),expires_hours:z.number().int().min(1).max(720).default(24)});
export type ApiResult<T>={data:T;meta?:Record<string,unknown>};
export type ShareTargetType = 'board'|'post'|'section'|'submission'|'group';
/** Only group grants remain; sections/posts are already filtered by the server. */
export interface BoardView { group_only?: boolean; }

// POST-02: audio shares the existing attachment lifecycle and quota budget.
export const AUDIO_MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4'] as const;
export const AUDIO_MAX_BYTES = 1024 ** 2;
export const AUDIO_MAX_SECONDS = 90;
export interface UploadPolicy { images_only: boolean; images_and_audio_only?: boolean; max_bytes: number; audio_mime_types?: readonly string[]; audio_max_bytes?: number; audio_max_seconds?: number; }
export interface PostDraft { attachments?: PostView['attachments']; }

// Batch 2 additions. Keep these declarations together to ease parallel batch merges.
export type ReactionMode = 'like'|'vote'|'star'|'grade';
export interface Board { reaction_mode:ReactionMode; word_filter:boolean; }
export interface Post { filter_reason?:string|null; }
export interface ReactionSummary { mode:ReactionMode; count:number; mine:number|null; up?:number; down?:number; average?:number; }
export interface PostView { reactions:ReactionSummary; grade?:number|null; filter_reason?:string|null; filtered?:boolean; }
export interface BoardView { filtered?:boolean; }
export interface PostCreateResult { post_id:string; view:BoardView; filtered?:boolean; }
export const reactionInput = z.object({
  value:z.number().int().optional(), liked:z.boolean().optional(), version:z.number().int().positive(),
}).refine(data => data.liked === undefined || data.value === undefined, '반응 입력은 한 가지 방식으로 보내주세요.');
export const gradeInput = z.object({ value:z.number().int().min(0).max(100), version:z.number().int().positive() });
export const gradeDeleteInput = z.object({ version:z.number().int().positive() });
export type BoardTemplateId = 'blank'|'debate'|'groups'|'check-in'|'questions'|'kwl'|'reflection';
export interface BoardTemplate { id:BoardTemplateId; title:string; description:string; format:BoardFormat; sections:readonly string[]; moderation:boolean; allow_comments:boolean; reaction_mode:ReactionMode; }
export const BOARD_TEMPLATES:readonly BoardTemplate[] = [
  { id:'blank', title:'빈 게시판', description:'', format:'wall', sections:['우리의 생각'], moderation:false, allow_comments:true, reaction_mode:'like' },
  { id:'debate', title:'토론', description:'찬성과 반대의 근거를 나누고 궁금한 점을 질문해요.', format:'columns', sections:['찬성','반대','질문'], moderation:false, allow_comments:true, reaction_mode:'vote' },
  { id:'groups', title:'모둠 활동', description:'모둠별 생각과 활동 결과를 모아요.', format:'columns', sections:['1모둠','2모둠','3모둠','4모둠','5모둠','6모둠'], moderation:false, allow_comments:true, reaction_mode:'like' },
  { id:'check-in', title:'출석·오늘의 기분', description:'오늘의 기분과 함께 출석 인사를 남겨요.', format:'table', sections:['출석','오늘의 기분'], moderation:false, allow_comments:false, reaction_mode:'like' },
  { id:'questions', title:'질문 받기', description:'궁금한 점을 남기고 함께 답을 찾아요.', format:'columns', sections:['질문','답변 완료'], moderation:true, allow_comments:true, reaction_mode:'vote' },
  { id:'kwl', title:'KWL', description:'배우기 전과 후의 생각을 비교해요.', format:'columns', sections:['알고 있는 것','알고 싶은 것','알게 된 것'], moderation:false, allow_comments:true, reaction_mode:'like' },
  { id:'reflection', title:'수업 성찰', description:'오늘의 배움을 돌아보고 다음 질문을 남겨요.', format:'columns', sections:['좋았던 점','어려웠던 점','더 알고 싶은 점'], moderation:false, allow_comments:true, reaction_mode:'star' },
];
export const FILTERED_POST_MESSAGE = '부적절한 표현이 있어 선생님 확인 후 공개됩니다.';
export function reactionSummaryText(summary:ReactionSummary):string {
  switch (summary.mode) {
    case 'vote': return `찬성 ${summary.up ?? 0} · 반대 ${summary.down ?? 0}`;
    case 'star': return `별점 ${(summary.average ?? 0).toFixed(1)} · ${summary.count}명`;
    case 'grade': return '교사 점수';
    default: return `좋아요 ${summary.count}`;
  }
}

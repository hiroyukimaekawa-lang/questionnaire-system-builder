'use server';
import {revalidatePath} from 'next/cache';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {appUrl} from '@/lib/env';

async function actor(){
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)throw new Error('ログインが必要です。');
  return {supabase,user};
}

async function authUserExistsByEmail(email:string){
  const admin=createAdminClient();
  for(let page=1;;page++){
    const {data,error}=await admin.auth.admin.listUsers({page,perPage:100});
    if(error)throw error;
    if(data.users.some(user=>user.email?.trim().toLowerCase()===email))return true;
    if(!data.nextPage||page>=data.nextPage)return false;
  }
}

type InvitationState={id:string;status:string;accepted_at:string|null};
async function restoreInvitations(supabase:any,rows:InvitationState[]){
  for(const row of rows){
    const {error}=await supabase.from('survey_invitations').update({status:row.status,accepted_at:row.accepted_at}).eq('id',row.id);
    if(error)return false;
  }
  return true;
}

export async function inviteViewerAction(surveyId:string,_:unknown,formData:FormData){
  try{
    const {supabase,user}=await actor();
    const email=String(formData.get('email')??'').trim().toLowerCase();
    if(!/^\S+@\S+\.\S+$/.test(email))return {error:'メールアドレスを確認してください。'};
    const {data:survey}=await supabase.from('surveys').select('id').eq('id',surveyId).maybeSingle();
    if(!survey)return {error:'この案件を共有する権限がありません。'};
    const now=new Date().toISOString();
    const {error:expireError}=await supabase.from('survey_invitations').update({status:'expired'}).eq('survey_id',surveyId).eq('email',email).eq('status','pending').lte('expires_at',now);
    if(expireError)return {error:'招待状態を確認できませんでした。'};
    const {data:activeInvitation,error:activeInvitationError}=await supabase.from('survey_invitations').select('id').eq('survey_id',surveyId).eq('email',email).in('status',['pending','accepted']).maybeSingle();
    if(activeInvitationError)return {error:'招待状態を確認できませんでした。'};
    if(activeInvitation)return {error:'このメールアドレスは招待済みです。'};
    const admin=createAdminClient();
    const {data:existing,error:profileError}=await admin.from('profiles').select('id,is_active').eq('email',email).maybeSingle();
    if(profileError)return {error:'プロフィールを確認できませんでした。'};
    if(!existing){
      if(await authUserExistsByEmail(email))return {error:'既存の認証アカウントを確認できましたが、管理プロフィールがありません。管理者に確認してください。'};
    }else if(!existing.is_active){
      return {error:'このアカウントは利用停止中です。'};
    }
    const {data:invitation,error}=await supabase.from('survey_invitations').insert({survey_id:surveyId,email,permission:'viewer',invited_by:user.id}).select('id').single();
    if(error||!invitation)return {error:error?.code==='23505'?'このメールアドレスは招待済みです。':'招待を登録できませんでした。'};
    if(existing){
      let addedMember=false;
      const {data:member,error:memberLookupError}=await admin.from('survey_members').select('permission').eq('survey_id',surveyId).eq('user_id',existing.id).maybeSingle();
      if(memberLookupError){await admin.from('survey_invitations').delete().eq('id',invitation.id);return {error:'共有状態を確認できませんでした。'};}
      if(!member){
        const {error:memberError}=await admin.from('survey_members').insert({survey_id:surveyId,user_id:existing.id,permission:'viewer',invited_by:user.id});
        if(memberError){await admin.from('survey_invitations').delete().eq('id',invitation.id);return {error:'閲覧権限を付与できませんでした。'};} addedMember=true;
      }
      const {error:acceptError}=await admin.from('survey_invitations').update({status:'accepted',invited_user_id:existing.id,accepted_at:new Date().toISOString()}).eq('id',invitation.id);
      if(acceptError){if(addedMember)await admin.from('survey_members').delete().eq('survey_id',surveyId).eq('user_id',existing.id);await admin.from('survey_invitations').delete().eq('id',invitation.id);return {error:'招待状態を更新できませんでした。'};}
      revalidatePath(`/admin/surveys/${surveyId}/sharing`);revalidatePath('/admin/invitations');
      return {success:'既存ユーザーへ閲覧権限を付与しました。'};
    }
    const {error:inviteError}=await admin.auth.admin.inviteUserByEmail(email,{redirectTo:`${appUrl()}/auth/confirm?next=/admin`});
    if(inviteError){
      // The auth trigger no longer creates membership. Removing this invitation
      // therefore leaves no survey access even if Auth created a user first.
      await admin.from('survey_invitations').delete().eq('id',invitation.id);
      return {error:'招待メールを送信できませんでした。設定を確認してください。'};
    }
    revalidatePath(`/admin/surveys/${surveyId}/sharing`);revalidatePath('/admin/invitations');
    return {success:'招待メールを送信しました。'};
  }catch(error){return {error:error instanceof Error?error.message:'招待に失敗しました。'};}
}

export async function suspendInvitationAction(invitationId:string){
  try{const {supabase}=await actor();const {data:invitation,error}=await supabase.from('survey_invitations').select('survey_id,email,invited_user_id,status,accepted_at').eq('id',invitationId).single();if(error||!invitation)return {error:'アクセスを停止できませんでした。'};const admin=createAdminClient();let userId=invitation.invited_user_id;if(!userId){const {data:profile,error:profileError}=await admin.from('profiles').select('id').eq('email',invitation.email).maybeSingle();if(profileError)return {error:'プロフィールを確認できませんでした。'};userId=profile?.id??null;}const {data:history,error:historyError}=await supabase.from('survey_invitations').select('id,status,accepted_at').eq('survey_id',invitation.survey_id).or(`invited_user_id.eq.${userId??'00000000-0000-0000-0000-000000000000'},and(invited_user_id.is.null,email.eq.${invitation.email})`).in('status',['pending','accepted']);if(historyError)return {error:'招待履歴を確認できませんでした。'};const previous=(history??[]) as InvitationState[];const ids=previous.map(row=>row.id);if(ids.length){const {error}=await supabase.from('survey_invitations').update({status:'suspended',accepted_at:null}).in('id',ids);if(error)return {error:'アクセスを停止できませんでした。'};}if(userId){const {data:member,error:memberLookupError}=await supabase.from('survey_members').select('id').eq('survey_id',invitation.survey_id).eq('user_id',userId).maybeSingle();if(memberLookupError){const restored=await restoreInvitations(supabase,previous);return {error:restored?'アクセスを停止できませんでした。':'アクセス停止後の整合性を確認できません。'};}if(member){const {data:deleted,error:deleteError}=await supabase.from('survey_members').delete().eq('survey_id',invitation.survey_id).eq('user_id',userId).select('id').maybeSingle();if(deleteError||!deleted){const restored=await restoreInvitations(supabase,previous);return {error:restored?'共有解除に失敗しました。':'共有解除後の整合性を確認できません。'};}}}revalidatePath('/admin/invitations');revalidatePath(`/admin/surveys/${invitation.survey_id}/sharing`);return {success:'アクセスを停止しました。'};}catch{return {error:'アクセスを停止できませんでした。'};}
}

export async function resendInvitationAction(invitationId:string){
  try{
    const {supabase}=await actor();
    const {data:invitation}=await supabase.from('survey_invitations').select('id,email,survey_id').eq('id',invitationId).single();
    if(!invitation)return {error:'招待が見つかりません。'};
    const admin=createAdminClient();
    const {data:existing,error:profileError}=await admin.from('profiles').select('id,is_active').eq('email',invitation.email).maybeSingle();
    if(profileError)return {error:'プロフィールを確認できませんでした。'};
    if(existing&&!existing.is_active)return {error:'このアカウントは利用停止中です。'};
    if(!existing&&await authUserExistsByEmail(invitation.email))return {error:'既存の認証アカウントを確認できましたが、管理プロフィールがありません。管理者に確認してください。'};
    if(existing){
      let addedMember=false;
      const {data:member,error:memberError}=await admin.from('survey_members').select('id').eq('survey_id',invitation.survey_id).eq('user_id',existing.id).maybeSingle();
      if(memberError)return {error:'共有状態を確認できませんでした。'};
      if(!member){
        const {error}=await supabase.from('survey_members').insert({survey_id:invitation.survey_id,user_id:existing.id,permission:'viewer'});
        if(error)return {error:'閲覧権限を付与できませんでした。'}; addedMember=true;
      }
      const {error}=await supabase.from('survey_invitations').update({status:'accepted',accepted_at:new Date().toISOString(),invited_user_id:existing.id}).eq('id',invitationId);
      if(error){if(addedMember)await supabase.from('survey_members').delete().eq('survey_id',invitation.survey_id).eq('user_id',existing.id);return {error:'招待状態を更新できませんでした。'};}
      revalidatePath('/admin/invitations');revalidatePath(`/admin/surveys/${invitation.survey_id}/sharing`);
      return {success:'既存ユーザーの共有権限を復旧しました。'};
    }
    const {error:inviteError}=await admin.auth.admin.inviteUserByEmail(invitation.email,{redirectTo:`${appUrl()}/auth/confirm?next=/admin`});
    if(inviteError)return {error:'招待メールを再送できませんでした。'};
    const expiresAt=new Date(Date.now()+24*60*60*1000).toISOString();
    const {error}=await supabase.from('survey_invitations').update({status:'pending',expires_at:expiresAt,accepted_at:null,invited_user_id:null}).eq('id',invitationId);
    if(error)return {error:'招待状態を更新できませんでした。'};
    revalidatePath('/admin/invitations');revalidatePath(`/admin/surveys/${invitation.survey_id}/sharing`);
    return {success:'招待メールを再送しました。'};
  }catch{return {error:'招待メールを再送できませんでした。'};}
}

export async function deleteInvitationAction(invitationId:string){
  try{const {supabase}=await actor();const {data}=await supabase.from('survey_invitations').select('survey_id,email,invited_user_id').eq('id',invitationId).single();if(!data)return {error:'招待が見つかりません。'};let userId=data.invited_user_id;if(!userId){const admin=createAdminClient();const {data:profile,error}=await admin.from('profiles').select('id').eq('email',data.email).maybeSingle();if(error)return {error:'プロフィールを確認できませんでした。'};userId=profile?.id??null;}if(userId){const {error}=await supabase.from('survey_members').delete().eq('survey_id',data.survey_id).eq('user_id',userId);if(error)return {error:'共有解除に失敗しました。'};}const {error}=await supabase.from('survey_invitations').delete().eq('id',invitationId);if(error)return {error:'招待を削除できませんでした。'};revalidatePath('/admin/invitations');revalidatePath(`/admin/surveys/${data.survey_id}/sharing`);return {success:'招待とアクセス権を削除しました。'};}catch{return {error:'招待を削除できませんでした。'};}
}

export async function removeSurveyMemberAction(surveyId:string,userId:string){
  try{const {supabase}=await actor();const {data:member,error:lookupError}=await supabase.from('survey_members').select('permission,invited_by').eq('survey_id',surveyId).eq('user_id',userId).maybeSingle();if(lookupError)return {error:'共有状態を確認できませんでした。'};if(!member)return {error:'共有中のユーザーが見つかりません。'};const admin=createAdminClient();const {data:profile,error:profileError}=await admin.from('profiles').select('email').eq('id',userId).maybeSingle();if(profileError||!profile?.email)return {error:'プロフィールを確認できませんでした。'};const [{data:direct,error:directError},{data:legacy,error:legacyError}]=await Promise.all([supabase.from('survey_invitations').select('id,status,accepted_at').eq('survey_id',surveyId).eq('invited_user_id',userId).in('status',['pending','accepted']),supabase.from('survey_invitations').select('id,status,accepted_at').eq('survey_id',surveyId).is('invited_user_id',null).eq('email',profile.email).in('status',['pending','accepted'])]);if(directError||legacyError)return {error:'招待履歴を確認できませんでした。'};const previous=[...(direct??[]),...(legacy??[])] as InvitationState[];const historyIds=previous.map(item=>item.id);if(historyIds.length){const {error}=await supabase.from('survey_invitations').update({status:'suspended',accepted_at:null}).in('id',historyIds);if(error)return {error:'招待履歴を更新できませんでした。'};}const {data,error}=await supabase.from('survey_members').delete().eq('survey_id',surveyId).eq('user_id',userId).select('id').maybeSingle();if(error||!data){const restored=await restoreInvitations(supabase,previous);return {error:restored?'共有解除に失敗しました。':'共有解除後の整合性を確認できません。'};}revalidatePath(`/admin/manage/${surveyId}/sharing`);revalidatePath('/admin/invitations');return {success:'共有を解除しました。'};}catch{return {error:'共有解除に失敗しました。'};}
}

import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const source=()=>readFile(new URL('../app/admin/invitation-actions.ts',import.meta.url),'utf8');

test('招待処理はprofiles不在時だけページングAuth照合を行い、既存Authユーザーへ再招待しない',async()=>{
  const code=await source();
  assert.match(code,/listUsers\(\{page,perPage:100\}\)/);
  assert.match(code,/if\(await authUserExistsByEmail\(email\)\)return/);
  assert.match(code,/if\(existing\)\{/);
  assert.doesNotMatch(code,/auth\.admin\.getUserByEmail/);
});

test('既存メンバーの権限をviewerで上書きしない',async()=>{
  const code=await source();
  assert.match(code,/from\('survey_members'\)\.select\('permission'\)/);
  assert.match(code,/if\(!member\)[\s\S]*?permission:'viewer'/);
  assert.doesNotMatch(code,/survey_members'\)\.upsert\([\s\S]*permission:'viewer'/);
});

test('停止中プロフィールは自動復活せず招待処理を拒否する',async()=>{
  const code=await source();
  assert.match(code,/!existing\.is_active/);
  assert.doesNotMatch(code,/profiles.*update\(\{[^}]*is_active/);
});

test('プロフィール検索エラーを不在として扱わず安全に停止する',async()=>{
  const code=await source();
  assert.match(code,/data:existing,error:profileError/);
  assert.match(code,/if\(profileError\)return \{error:'プロフィールを確認できませんでした。'\}/);
});

test('期限切れpendingを先に更新し、失敗時は重複判定へ進まない',async()=>{
  const code=await source();
  assert.ok(code.indexOf("update({status:'expired'})")<code.indexOf("in('status',['pending','accepted'])"));
  assert.match(code,/if\(expireError\)return/);
});

test('再送は既存プロフィールにAuth招待を送らずmembershipを復旧する',async()=>{
  const code=await source();
  const resend=code.slice(code.indexOf('export async function resendInvitationAction'),code.indexOf('export async function deleteInvitationAction'));
  assert.match(resend,/from\('profiles'\)/);
  assert.match(resend,/status:'accepted'/);
  assert.match(resend,/permission:'viewer'/);
  assert.ok(resend.indexOf("if(existing){")<resend.indexOf('inviteUserByEmail'));
});

test('共有解除はsurvey_idとuser_idを指定し、Authやprofilesを削除しない',async()=>{
  const code=await source();
  assert.match(code,/removeSurveyMemberAction\(surveyId:string,userId:string\)/);
  assert.match(code,/from\('survey_members'\)\.delete\(\)\.eq\('survey_id',surveyId\)\.eq\('user_id',userId\)/);
  assert.doesNotMatch(code,/auth\.admin\.deleteUser/);
  assert.doesNotMatch(code,/from\('profiles'\)\.delete/);
});

test('共有解除はinvited_user_idがないpending履歴もメール照合で停止する',async()=>{
  const code=await source();
  assert.match(code,/is\('invited_user_id',null\)\.eq\('email',profile\.email\)/);
  assert.match(code,/in\('status',\['pending','accepted'\]\)/);
  assert.match(code,/status:'suspended'/);
});

test('Authのみ存在する再送対象にはinviteUserByEmailを再実行しない',async()=>{
  const code=await source();
  const resend=code.slice(code.indexOf('export async function resendInvitationAction'),code.indexOf('export async function deleteInvitationAction'));
  assert.match(resend,/authUserExistsByEmail\(invitation\.email\)/);
  assert.match(resend,/管理プロフィールがありません/);
});

test('membershipまたはaccepted更新失敗時は成功を返さず補償削除する',async()=>{
  const code=await source();
  assert.match(code,/if\(acceptError\)/);
  assert.match(code,/if\(error\|\|!data\)/);
  assert.match(code,/status:'accepted',accepted_at:new Date\(\)\.toISOString\(\)/);
});

test('アクセス停止もNULL invited_user_idをメール照合し、membership失敗時に補償結果を検査する',async()=>{
  const code=await source();
  const suspend=code.slice(code.indexOf('export async function suspendInvitationAction'),code.indexOf('export async function resendInvitationAction'));
  assert.match(suspend,/profiles.*select\('id'\).*eq\('email',invitation\.email\)/);
  assert.match(suspend,/in\('status',\['pending','accepted'\]\)/);
  assert.match(suspend,/restoreInvitations\(supabase,previous\)/);
  assert.match(suspend,/アクセス停止後の整合性を確認できません/);
});

test('補償ヘルパーは1件でも復元失敗ならfalseを返す',async()=>{
  const code=await source();
  assert.match(code,/if\(error\)return false/);
  assert.match(code,/async function restoreInvitations[\s\S]*?return true;\n\}/);
});

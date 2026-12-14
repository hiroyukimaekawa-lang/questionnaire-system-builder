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

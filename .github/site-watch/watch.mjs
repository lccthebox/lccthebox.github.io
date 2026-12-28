import { execFileSync } from 'node:child_process';
import { SITES, MARKER, checkAll, decide } from './core.mjs';

const dryRun = process.argv.includes('--dry-run');
const repo = process.env.GITHUB_REPOSITORY;
const runUrl = `https://github.com/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
const api = (method, path, body) => JSON.parse(execFileSync('gh', ['api', '-X', method, `repos/${repo}/${path}`, ...(body ? ['--input', '-'] : [])],
  { input: body ? JSON.stringify(body) : undefined, encoding: 'utf8', timeout: 60000 }) || 'null');

function apply(plan, issue) {
  if (plan.action === 'create') {
    // 담당자로 지정해야 저장소 알림 설정과 상관없이 메일 대상이 된다.
    return api('POST', 'issues', { title: plan.title, body: plan.body, assignees: [repo.split('/')[0]] });
  }
  if (plan.action === 'update') api('PATCH', `issues/${issue.number}`, { title: plan.title, body: plan.body });
  if (plan.comment) api('POST', `issues/${issue.number}/comments`, { body: plan.comment });
  if (plan.action === 'close') api('PATCH', `issues/${issue.number}`, { state: 'closed' });
  return issue;
}

if (process.env.TEST_ALERT) {
  const issue = apply({ action: 'create', title: '알림 시험(실제 문제 아님)', body: `이 메일이 왔다면 사이트 감시 알림이 제대로 가는 것입니다.\n\n${runUrl}` });
  apply({ action: 'close', comment: '시험을 마쳤습니다.' }, issue);
  console.log(`알림 시험 이슈 ${issue.number}`);
}

const results = await checkAll(SITES);
const failing = results.filter(r => !r.ok);
console.log(`확인 ${results.length}곳, 문제 ${failing.length}곳`);
for (const r of failing) console.log(`- ${r.name}: ${r.detail}`);
if (dryRun) process.exit(failing.length ? 1 : 0);
const open = api('GET', 'issues?state=open&per_page=100').find(i => i.user?.login === 'github-actions[bot]' && i.body?.includes(MARKER));
const plan = decide(results, open, runUrl);
apply(plan, open);
console.log(`알림: ${plan.action}`);

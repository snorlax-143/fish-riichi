import assert from 'node:assert/strict';

export async function checkLayout(page) {
  const conflicts = await page.evaluate(() => {
    const items = [];
    const issues = [];
    const area = document.querySelector('.felt').getBoundingClientRect();
    for (const node of document.querySelectorAll('.chair,.backs,.center,.tableName,.current,.indicator,.river .tile,.melds .meld')) {
      const parent = node.closest('.river,.melds') ?? node;
      const rect = node.getBoundingClientRect();
      if (rect.left < area.left-1 || rect.top < area.top-1 || rect.bottom>area.bottom+1 || rect.right>area.right+1) {
        issues.push(parent.className + ' is clipped');
      }
      for (const [group,previous] of items) {
        if (group===parent) continue;
        if (Math.min(previous.right,rect.right)-Math.max(previous.left,rect.left)>1
          && Math.min(previous.bottom,rect.bottom)-Math.max(previous.top,rect.top)>1) {
          issues.push(group.className + ' overlaps ' + parent.className);
        }
      }
      items.push([parent,rect]);
    }
    if (document.documentElement.scrollWidth>innerWidth+1) issues.push('horizontal overflow');
    for (const chair of document.querySelectorAll('.chair')) {
      const stick=chair.querySelector('.stick')?.getBoundingClientRect();
      const score=chair.querySelector('strong');
      const points=score.getBoundingClientRect();
      if (stick && points.top<stick.bottom && points.right>stick.left) issues.push('riichi covers score');
      if (score.scrollWidth>score.clientWidth+1) issues.push(chair.className+' clips score');
    }
    const canvas=document.querySelector('canvas');
    if (canvas && canvas.width*canvas.height>1800000) issues.push('oversized drawing buffer');
    const rack=document.querySelector('.rack');
    if (rack && rack.getBoundingClientRect().bottom>innerHeight+4) issues.push('hand below fold');
    return [...new Set(issues)];
  });
  assert.deepEqual(conflicts, [], page.viewportSize().width + 'px: ' + conflicts.join(', '));
}

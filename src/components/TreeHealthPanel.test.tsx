// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TreeHealthPanel } from './TreeHealthPanel';
import type { HealthIssue } from '../lib/treeHealth';

afterEach(cleanup);
const issues: HealthIssue[] = [
  {
    id: 'parent-born-after-child:C,P',
    rule: 'parent-born-after-child',
    severity: 'conflict',
    message: 'P is recorded as a parent of C but was born after them.',
    personIds: ['C', 'P'],
  },
  {
    id: 'implausible-age:O',
    rule: 'implausible-age',
    severity: 'unlikely',
    message: 'O would be at least 130 years old.',
    hint: 'They are marked as living.',
    personIds: ['O'],
    fix: { kind: 'mark-deceased', personId: 'O' },
  },
  {
    id: 'unassigned-connection:link',
    rule: 'unassigned-connection',
    severity: 'incomplete',
    message: 'The connection between A and B has no relationship type.',
    personIds: ['A', 'B'],
    relationId: 'link',
  },
];
function panel(list = issues) {
  const props = { onShow: vi.fn(), onFix: vi.fn(), onClose: vi.fn() };
  render(<TreeHealthPanel issues={list} {...props} />);
  return props;
}

describe('Tree check panel', () => {
  it('groups issues by severity and summarizes the counts', () => {
    panel();
    const region = screen.getByRole('region', { name: 'Tree check' });
    expect(document.activeElement).toBe(region);
    expect(screen.getByRole('status').textContent).toBe('1 conflict · 1 unlikely · 1 to tidy up');
    const groups = within(region).getAllByRole('heading', { level: 3 });
    expect(groups.map((heading) => heading.textContent)).toEqual([
      ' Conflicts 1',
      ' Unlikely 1',
      ' To tidy up 1',
    ]);
    expect(screen.getByText('They are marked as living.').className).toBe('tiny');
  });

  it('shows people, opens connections and applies fixes', async () => {
    const user = userEvent.setup();
    const props = panel();
    const items = screen.getAllByRole('listitem');
    await user.click(within(items[0]).getByRole('button', { name: 'Show' }));
    expect(props.onShow).toHaveBeenCalledWith(issues[0]);
    await user.click(within(items[1]).getByRole('button', { name: 'Mark deceased' }));
    expect(props.onFix).toHaveBeenCalledWith({ kind: 'mark-deceased', personId: 'O' });
    expect(within(items[0]).queryByRole('button', { name: 'Mark deceased' })).toBeNull();
    await user.click(within(items[2]).getByRole('button', { name: 'Open connection' }));
    expect(props.onShow).toHaveBeenLastCalledWith(issues[2]);
  });

  it('keeps keyboard focus in the list when a fix resolves its issue', async () => {
    const user = userEvent.setup();
    const props = { onShow: vi.fn(), onClose: vi.fn() };
    const view = render(<TreeHealthPanel issues={issues} onFix={() => {}} {...props} />);
    const onFix = vi.fn(() =>
      view.rerender(<TreeHealthPanel issues={[issues[0], issues[2]]} onFix={onFix} {...props} />),
    );
    view.rerender(<TreeHealthPanel issues={issues} onFix={onFix} {...props} />);
    await user.click(screen.getByRole('button', { name: 'Mark deceased' }));
    expect(onFix).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open connection' }));
    // Showing a person leaves focus on the button that was pressed.
    const show = screen.getByRole('button', { name: 'Show' });
    await user.click(show);
    expect(document.activeElement).toBe(show);
  });

  it('closes with Escape without letting the editor clear the selection', async () => {
    const user = userEvent.setup();
    const props = panel();
    const outer = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    window.addEventListener('keydown', outer);
    await user.keyboard('{Escape}');
    window.removeEventListener('keydown', outer);
    expect(props.onClose).toHaveBeenCalledOnce();
    expect(outer).toHaveReturnedWith(true);
    await user.click(screen.getByRole('button', { name: 'Close tree check' }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it('says when there is nothing to fix', () => {
    panel([]);
    expect(screen.getByRole('status').textContent).toBe('No problems found.');
    expect(screen.queryByRole('list')).toBeNull();
  });
});

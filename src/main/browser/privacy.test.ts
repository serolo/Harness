import { describe, expect, it } from 'vitest';
import { normalizeCodex } from '../harness/codex';
import { createClaudeStreamNormalizer } from '../harness/parser';
import { webUrl, interactionStep, routePattern } from './actions';
import { validationProposal } from './knowledge';

describe('browser privacy boundaries', () => {
  it('accepts web sites and loopback but rejects other schemes and embedded credentials', () => {
    expect(webUrl('localhost:5173/cart')?.href).toBe(
      'http://localhost:5173/cart',
    );
    expect(webUrl('https://example.test/')?.origin).toBe(
      'https://example.test',
    );
    for (const input of [
      '',
      'javascript:alert(1)',
      'file:///etc',
      'data:text/plain,hello',
      'harness://settings',
      'https://user:pass@example.test',
      'https://example.test/' + 'x'.repeat(4096),
    ]) {
      expect(webUrl(input)).toBeUndefined();
    }
  });

  it('keeps structural routes and actions while dropping identifiers and arbitrary content', () => {
    const url = new URL(
      'https://example.test/users/alice/orders/123/cart?q=private#receipt',
    );
    expect(routePattern(url)).toBe('/users/:id/orders/:id/cart');
    expect(interactionStep('click', 'button', 'add-to-cart')).toContain(
      'add-to-cart',
    );
    expect(interactionStep('fill', 'input', 'alice@example.test')).toBe(
      'Fill input',
    );
    expect(interactionStep('fill', 'input', 'session-token')).toBe(
      'Fill input',
    );
    expect(interactionStep('click', 'button', null, 2)).toBe(
      'Click button (position 2)',
    );
    expect(interactionStep('read', 'button', 'x')).toBeUndefined();
    expect(interactionStep('click', 'custom text', 'x')).toBeUndefined();
  });

  it('masks codes after compound authentication routes and named resources', () => {
    for (const path of [
      '/reset-password/abcdef',
      '/auth/verify/abcdef',
      '/api/accept-invite/abcdef',
      '/projects/abcdef/tasks',
    ]) {
      expect(
        routePattern(new URL('https://example.test' + path)),
      ).not.toContain('abcdef');
    }
  });

  it('rejects replaced steps, secret-like notes and full URLs before proposal creation', () => {
    const steps = ['Visit /cart', 'Click button'];
    const review = {
      action: 'propose' as const,
      workspaceId: 'ws',
      contextId: 'chat',
      panelId: 'panel',
      title: 'Cart',
      note: 'Confirm total',
      steps,
    };
    expect(() =>
      validationProposal('project', review, [...steps].reverse()),
    ).toThrow(/changed/i);
    for (const note of ['password=example', 'https://host/cart?account=1']) {
      expect(() =>
        validationProposal('project', { ...review, note }, steps),
      ).toThrow(/credentials/i);
    }
    expect(validationProposal('project', review, steps)).toMatchObject({
      projectId: 'project',
      workspaceId: 'ws',
      operations: [
        {
          op: 'create',
          content: expect.stringMatching(
            /Visit \/cart[\s\S]*Click button[\s\S]*Confirm total/,
          ),
        },
      ],
    });
  });

  it.each([
    'mcp__harness-browser__fill',
    'mcp__claude-in-chrome__form_input',
    'claude-in-chrome.form_input',
  ])(
    'preserves activity but omits %s inputs, permission details and results from transcripts',
    (name) => {
      const claude = createClaudeStreamNormalizer();
      const input = { selector: '#name', value: 'private input' };
      const results = [
        {
          type: 'control_request',
          request: {
            subtype: 'can_use_tool',
            tool_name: name,
            input,
            description: 'private details',
          },
        },
        {
          type: 'assistant',
          message: {
            content: [{ type: 'tool_use', name, id: 'mcp-1', input }],
          },
        },
        {
          type: 'user',
          message: {
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'mcp-1',
                content: 'private result',
              },
              {
                type: 'tool_result',
                tool_use_id: 'unknown',
                content: [
                  { type: 'text', text: '[Harness browser] private page' },
                ],
              },
              {
                type: 'tool_result',
                tool_use_id: 'unrelated',
                content: 'ordinary tool output',
              },
            ],
          },
        },
      ].flatMap((message) => claude.normalize(message));
      const transcript = JSON.stringify(results);
      expect(transcript).toContain('ordinary tool output');
      expect(transcript).toContain('session_activity');
      expect(transcript).toContain('permission_request');
      expect(transcript).not.toContain('private');
    },
  );

  it.each(['eviction', 'terminal candidate'])(
    'protects delayed Chrome results after %s and retains paired ordinary output',
    (boundary) => {
      const claude = createClaudeStreamNormalizer({ chromeEnabled: true });
      const call = (name: string, id: string) =>
        claude.normalize({
          type: 'assistant',
          message: { content: [{ type: 'tool_use', name, id, input: {} }] },
        });
      call('mcp__claude-in-chrome__form_input', 'chrome-1');
      if (boundary === 'eviction') {
        for (let i = 0; i < 129; i++) call('Read', 'read-' + i);
      } else {
        claude.normalize({ type: 'result', subtype: 'success' });
      }
      call('Read', 'ordinary');
      const results = claude.normalize({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'chrome-1',
              content: [{ type: 'text', text: 'private page' }],
            },
            {
              type: 'tool_result',
              tool_use_id: 'unknown',
              content: 'private orphan',
            },
            { type: 'tool_result', content: 'private unidentified output' },
            {
              type: 'tool_result',
              tool_use_id: 'ordinary',
              content: 'ordinary tool output',
            },
          ],
        },
      });
      expect(JSON.stringify(results)).toContain('ordinary tool output');
      expect(JSON.stringify(results)).not.toContain('private');
    },
  );

  it('omits browser tool inputs from Codex transcripts', () => {
    const input = { selector: '#name', value: 'private input' };
    for (const call of [
      { name: 'harness-browser.fill' },
      { name: 'fill', server: 'harness-browser' },
    ]) {
      expect(
        JSON.stringify(
          normalizeCodex({ type: 'tool_call', ...call, arguments: input }),
        ),
      ).not.toContain('private');
    }
  });
});

// Only fixed actions compiled into the comparison binary. Marks are local to
// this document and disappear on reload. No control object or bridge on window.
function _workflowComparison(step) {
  // WebKit may suspend layout while the Electron peer covers this window.
  if (document.hidden) return 250;
  const seen = (key) =>
    performance.getEntriesByName('comparison-' + key).length > 0;
  const mark = (key) => performance.mark('comparison-' + key);
  const locationStep =
    step === 'project' ||
    step.startsWith('registration-') ||
    step === 'location' ||
    step.startsWith('folder-') ||
    step.startsWith('crash-folder-');
  const rendered = (el) => {
    const bounds = el.getBoundingClientRect();
    if (!bounds.width || !bounds.height || el.closest('[inert]')) return false;
    for (let parent = el; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).opacity === '0') return false;
    }
    return (
      !el.matches('button,input') ||
      getComputedStyle(el).pointerEvents !== 'none'
    );
  };
  const visible = (el) =>
    el &&
    el.getClientRects().length > 0 &&
    (!locationStep || rendered(el)) &&
    getComputedStyle(el).visibility === 'visible' &&
    !el.closest('[hidden],[aria-hidden="true"]:not(svg)');
  const query = (selector, scope) =>
    [...(scope?.querySelectorAll(selector) ?? [])].find(visible);
  // Explicitly missing parents must not fall back to the document (e.g. a
  // hidden cached panel must never satisfy a query for the active tool).
  const byId = (id, ...scope) =>
    query('[data-testid="' + id + '"]', scope.length ? scope[0] : document);
  const text = (el) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const painted = (el) => {
    if (!visible(el) || el.childElementCount) return '';
    for (let node = el; node; node = node.parentElement) {
      if (getComputedStyle(node).opacity === '0') return '';
    }
    return text(el);
  };
  // A layout box alone does not prove that any glyphs were painted.
  // A native option need not have a DOM layout box, but its text must still
  // be available to the user when the menu opens.
  const readable = (element) => {
    const style = getComputedStyle(element);
    const transparent = (color) =>
      color === 'transparent' ||
      (/(?:,|\/)\s*0%?\)$/.test(color) && /^(?:rgba|hsla|color)\(/.test(color));
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.visibility !== 'collapse' &&
      style.opacity !== '0' &&
      parseFloat(style.fontSize) !== 0 &&
      !transparent(style.color) &&
      !transparent(style.webkitTextFillColor)
    );
  };
  const label = (element) => {
    const value = painted(element);
    if (!value) return '';
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && readable(element) ? value : '';
  };
  const button = (scope, label) =>
    [...(scope?.querySelectorAll('button') ?? [])].find(
      (el) => visible(el) && text(el) === label,
    );
  const enabled = (el) =>
    !!el && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const click = (key, el) => {
    if (seen(key)) return true;
    if (enabled(el)) {
      mark(key);
      el.click();
    }
    return false;
  };
  const unavailable = 'Capability unavailable in the Tauri development shell.';
  const project = query(
    '[data-testid="project-group"][data-project-id="dev-project"]',
    document,
  );
  const row = query(
    '[data-testid="workspace-item"][data-workspace-id="dev-workspace"]',
    project,
  );
  const select = query('button', row);
  const selected = () =>
    select?.getAttribute('aria-current') === 'true' &&
    text(byId('workspace-title')) === 'Development';
  if (
    !document.body ||
    !select ||
    !text(select).includes('Development') ||
    !row.querySelector('[data-testid="workspace-pinned-icon"]')
  )
    return 0;
  if (step === 'ready') {
    if (!seen('initial')) mark('initial');
    return 1;
  }
  const dialog = byId('new-workspace-dialog');
  const pressed = (el) => el?.getAttribute('aria-pressed') === 'true';
  const projectForm = () =>
    pressed(byId('location-project', dialog)) &&
    !pressed(byId('location-worktree', dialog)) &&
    text(byId('current-workspace-branch', dialog)).endsWith('branch: main.') &&
    !byId('worktree-name-input', dialog) &&
    !byId('branch-name-input', dialog) &&
    !byId('branch-item', dialog);
  if (step.startsWith('folder-')) {
    const [action, id] = step.split(':');
    const name = 'Project sample';
    const rows = [
      ...project.querySelectorAll('[data-testid="workspace-item"]'),
    ].filter(
      (item) =>
        visible(item) &&
        [...item.querySelectorAll('span')].some(
          (label) => painted(label) === name,
        ),
    );
    if (
      rows.length > 1 ||
      (rows.length && id && rows[0].dataset.workspaceId !== id)
    )
      return 253;
    const item = rows[0];
    const active =
      item &&
      !byId('restore-btn', item) &&
      !byId('workspace-operation-progress', item);
    const chosen = () =>
      query('button', item)?.getAttribute('aria-current') === 'true' &&
      text(byId('workspace-title')) === name;
    const toggle = byId('project-archived-toggle', project);
    switch (action) {
      case 'folder-create': {
        // The sidebar reveals its New Workspace action on keyboard focus.
        if (!seen('folder-open') && !byId('project-new-workspace', project)) {
          query('button[aria-expanded]', project)?.focus();
          return 0;
        }
        if (byId('workspace-creation-error')) return 254;
        if (seen('folder-submit')) return !dialog && active && chosen() ? 1 : 0;
        if (
          !click('folder-open', byId('project-new-workspace', project)) ||
          !click('folder-select', byId('location-project', dialog)) ||
          !projectForm()
        )
          return 0;
        const input = byId('workspace-name-input', dialog);
        if (!enabled(input) || !input.value) return 0;
        if (!seen('folder-name')) {
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            'value',
          ).set.call(input, name);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          mark('folder-name');
          return 0;
        }
        if (input.value === name)
          click('folder-submit', byId('create-workspace-submit', dialog));
        return 0;
      }
      case 'folder-selected':
        return active && chosen() && !dialog ? 1 : 254;
      case 'folder-reloaded':
        if (seen('folder-submit') || !active) return 0;
        if (!chosen()) {
          click('choose-loaded', query('button', item));
          return 0;
        }
        return byId('chat-fixture-prompt') ? 253 : 1;
      case 'folder-archive': {
        if (seen('archive-confirmed')) return !item && toggle ? 1 : 0;
        if (!active) return 0;
        if (!seen('folder-more')) {
          const bounds = item.getBoundingClientRect();
          item.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: bounds.left + 5,
              clientY: bounds.top + 5,
            }),
          );
          mark('folder-more');
          return 0;
        }
        if (!click('folder-archive-action', byId('workspace-menu-archive')))
          return 0;
        const panel = byId('workspace-archive-dialog');
        if (!panel) return 0;
        if (
          !text(panel).includes(name) ||
          !text(panel).includes('The checkout will be kept on disk.')
        )
          return 253;
        click('archive-confirmed', byId('workspace-archive-confirm', panel));
        return 0;
      }
      case 'folder-restore': {
        if (seen('restore-confirmed')) return active && !toggle ? 1 : 0;
        if (!item) {
          click('folder-archived', toggle);
          return 0;
        }
        if (!click('folder-restore-action', byId('restore-btn', item)))
          return 0;
        const panel = byId('workspace-restore-dialog');
        if (!panel) return 0;
        if (
          !text(panel).includes(name) ||
          !text(panel).includes('using the preserved checkout')
        )
          return 253;
        click('restore-confirmed', byId('workspace-restore-confirm', panel));
        return 0;
      }
      default:
        return 255;
    }
  }
  if (step === 'theme') {
    if (seen('initial')) return 0;
    if (!seen('reload')) mark('reload');
  } else if (step === 'chat-restored') {
    if (seen('initial') || seen('reload') || seen('chat-send')) return 0;
    if (!seen('restored')) mark('restored');
  } else if (step.startsWith('registration-')) {
    if (step === 'registration-add') {
      if (!seen('restored') && !seen('initial')) return 255;
    } else if (step.startsWith('registration-listed:')) {
      if (
        !seen(
          seen('registered-document')
            ? 'registration-again'
            : 'registration-add',
        )
      )
        return 255;
    } else if (step.startsWith('registration-reloaded:')) {
      if (seen('registration-add')) return 0;
      if (!seen('registered-document')) mark('registered-document');
    } else if (!seen('registered-document')) return 255;
  } else if (!seen(step.startsWith('chat') ? 'reload' : 'initial')) return 255;
  const main = button(dialog, 'main');
  const form = () =>
    main?.dataset.testid === 'branch-item' &&
    main.getAttribute('aria-pressed') === 'true' &&
    byId('workspace-name-input', dialog)?.value &&
    byId('branch-name-input', dialog)?.value &&
    byId('create-workspace-submit', dialog);
  const overlay = byId('settings-overlay');
  if (step.startsWith('registration-')) {
    const [action, id] = step.split(':');
    const groups = [
      ...document.querySelectorAll('[data-testid="project-group"]'),
    ];
    const secondary = groups.filter((group) => group !== project);
    if (secondary.length > 1) return 253;
    const item = secondary[0];
    // Modal libraries can hide the page beneath the confirmation.
    const valid = () =>
      visible(item) &&
      (!id || item.dataset.projectId === id) &&
      [...item.querySelectorAll('span')].some(
        (span) => painted(span) === 'Onboarding Repository',
      ) &&
      !item.querySelector(
        '[data-testid="project-new-workspace"],[data-testid="workspace-item"]',
      );
    if (action === 'registration-add' || action === 'registration-again') {
      if (seen(action))
        return item && !byId('add-project') ? (valid() ? 1 : 253) : 0;
      if (item) return 253;
      if (click(action + '-open', byId('add-project-button')))
        click(action, button(byId('add-project'), '+ Add local repo'));
      return 0;
    }
    if (action === 'registration-listed') {
      if (!id || !valid()) return 253;
      return painted(byId('workspace-title')) === 'Onboarding Repository' &&
        enabled(byId('open-registered-settings')) &&
        select.getAttribute('aria-current') !== 'true'
        ? 1
        : 0;
    }
    if (action === 'registration-reloaded') {
      if (seen('registration-add') || !item) return 0;
      return valid() ? 1 : 253;
    }
    if (action === 'registration-settings') {
      if (seen(action + '-close')) return !overlay && valid() ? 1 : 0;
      if (!click(action, byId('open-settings')) || !overlay) return 0;
      if (byId('settings-error', overlay)) return 254;
      if (
        !click(
          action + '-projects',
          button(byId('settings-nav-scroll', overlay), 'Projects'),
        ) ||
        !click(action + '-select', byId('repo-project-' + id, overlay))
      )
        return 0;
      if (
        text(query('h1', byId('repo-settings-content', overlay))) !==
          'Onboarding Repository' ||
        byId('repo-run-mode', overlay)?.value !== 'single' ||
        byId('repo-actions-run-mode-source', overlay)?.dataset.layer !==
          'default'
      )
        return 0;
      click(action + '-close', byId('settings-close', overlay));
      return 0;
    }
    if (action === 'registration-return') {
      if (item || byId('project-remove-confirm')) return 253;
      if (!selected()) click(action, select);
      return selected() ? 1 : 0;
    }
    if (
      [
        'registration-keep',
        'registration-remove',
        'registration-final',
      ].includes(action)
    ) {
      const confirm = byId('project-remove-confirm');
      const cancel = action === 'registration-keep';
      if (seen(action + '-end')) {
        if (confirm) return 0;
        return cancel ? (valid() ? 1 : 0) : !item ? 1 : 0;
      }
      if (!seen(action)) {
        if (!valid()) return 253;
        query('button[aria-expanded]', item)?.focus();
        click(action, byId('project-remove', item));
        return 0;
      }
      if (enabled(confirm))
        click(
          action + '-end',
          cancel ? button(confirm.parentElement, 'Cancel') : confirm,
        );
      return 0;
    }
    return 253;
  }
  const nav = (target) =>
    overlay &&
    byId('settings-disposable-notice', overlay) &&
    !byId('settings-error', overlay) &&
    click(target, byId('settings-nav-' + target, overlay)) &&
    byId('settings-section-' + target, overlay);
  switch (step) {
    case 'workspace':
      if (!click('select', select)) return 0;
      return selected() ? 1 : 0;
    case 'preview-clean':
    case 'preview-changed':
    case 'files':
    case 'changes': {
      if (!selected()) return 255;
      if (
        step === 'files' &&
        !byId('diff-panel') &&
        !click('files', byId('right-tool-files'))
      )
        return 0;
      const diff = byId('diff-panel');
      const target = step === 'changes' ? 'Changes' : 'All files';
      const tab = [...(diff?.querySelectorAll('[role=tab]') ?? [])].find(
        (el) => visible(el) && text(el).startsWith(target),
      );
      if (tab?.getAttribute('aria-selected') !== 'true') {
        click(target, tab);
        return 0;
      }
      if (
        diff.querySelector(
          '[data-testid^="git-stash"],[data-testid^="git-discard"],[data-testid="diff-view-show-anyway"],[data-testid="comment-popover"],[data-testid="git-push"],[data-testid="git-pull"],[data-testid="git-commit-description"],[data-testid^="git-stage-"],[data-testid^="git-unstage-"],[data-testid^="move-selected-"],[data-testid="fixture-git-staging"],[data-testid="branch-history"],[data-testid="diff-view-add-comment"],input[type=checkbox]',
        ) ||
        [...diff.querySelectorAll('button')].some((el) =>
          /^(?:Stage|Unstage|Commit|Push|Pull|Discard|Stash)\b/i.test(
            el.getAttribute('aria-label') || text(el),
          ),
        )
      )
        return 253;
      if (step !== 'changes') {
        const tree = byId('workspace-file-tree', diff);
        if (!tree) return 0;
        const readme = query('button[aria-label="README.md"]', tree);
        if (button(tree, 'Try again'))
          return step === 'files' && !readme && text(tree).includes(unavailable)
            ? 2
            : 252;
        if (!enabled(readme) || diff.querySelector('[role=alert]')) return 0;
        if (step === 'files') return 1;
        if (!click('open-readme', readme)) return 0;
        const preview = byId('workspace-review-text', diff);
        if (seen('close-readme'))
          return diff.querySelector('[data-testid="workspace-review-text"]')
            ? 0
            : 1;
        if (!preview) return 0;
        const expected =
          '# Disposable Tauri development workspace\n' +
          (step === 'preview-changed' ? '\nTracked comparison edit.\n' : '');
        if (preview.childElementCount || preview.textContent !== expected)
          return 254;
        click('close-readme', byId('workspace-review-close', diff));
        return 0;
      }
      const workbench = byId('fixture-git-workbench', diff);
      const bench = byId('git-workbench', diff);
      const sections = ['unstaged', 'staged'].map((area) =>
        byId('git-' + area + '-section', bench),
      );
      const counts = sections.map((el) => text(query('header span', el)));
      const rows = sections.map((el) => el?.querySelectorAll('li').length);
      const alert = query('[role=alert]', diff);
      if (alert) {
        if (!text(alert).includes(unavailable) || rows.some(Boolean))
          return 254;
        if (counts.every((n) => n === '0')) return 3;
        return counts.every((n) => n === '') ? 4 : 252;
      }
      if (
        !bench ||
        !workbench?.contains(bench) ||
        diff.querySelector(
          '[role=alert], [data-testid="workspace-review-text"]',
        ) ||
        text(query('.font-mono', byId('workbench-metadata', workbench))) !==
          'feature/tauri-dev-shell' ||
        byId('diff-view-loading', bench)
      )
        return 0;
      const changes = byId('git-file-changes', bench);
      if (
        counts.join(',') === '0,0' &&
        rows.join(',') === '0,0' &&
        text(changes) === 'Working tree clean.' &&
        !bench.querySelector('.monaco-diff-editor')
      )
        return 1;
      if (
        counts.join(',') !== '1,0' ||
        rows.join(',') !== '1,0' ||
        byId('git-file-unstaged-README.md', sections[0])?.getAttribute(
          'aria-pressed',
        ) !== 'true'
      )
        return 0;
      const expand = byId('workspace-review-expand', diff);
      if (expand?.getAttribute('aria-pressed') !== 'true') {
        click('expand', expand);
        return 0;
      }
      // Monaco hides its painted glyphs from accessibility tools. Check the
      // actual split geometry and rendered text, never a model or hidden input.
      const editor = query('.monaco-diff-editor', changes);
      const side = (name) => editor?.querySelector('.editor.' + name);
      const left = side('original')?.getBoundingClientRect();
      const right = side('modified')?.getBoundingClientRect();
      if (
        !left ||
        !right ||
        left.width <= 50 ||
        right.width <= 50 ||
        right.left < left.right - 1
      )
        return 0;
      const painted = (name) =>
        [...side(name).querySelectorAll('.view-lines')]
          .filter(
            (el) =>
              el.getClientRects().length &&
              getComputedStyle(el).visibility === 'visible',
          )
          .map(text)
          .join('')
          .replace(/\s/g, '');
      const before = painted('original'),
        after = painted('modified');
      if (!before || !after) return 0;
      const header = '#DisposableTauridevelopmentworkspace';
      const edited = header + 'Trackedcomparisonedit.';
      // Split layout can precede the last painted line on either mount.
      // Only exact prefixes may wait within the existing probe deadline.
      if (!header.startsWith(before) || !edited.startsWith(after)) return 254;
      if (before !== header || after !== edited) return 0;
      // Prove Refresh discarded the first view, even if both listings match.
      if (seen('refresh-review')) return seen('review-discarded') ? 2 : 0;
      const refresh = byId('workbench-refresh', workbench);
      if (enabled(refresh)) {
        new MutationObserver((_, observer) => {
          if (!bench.isConnected) {
            observer.disconnect();
            mark('review-discarded');
          }
        }).observe(workbench, { childList: true, subtree: true });
        click('refresh-review', refresh);
      }
      return 0;
    }
    case 'toolbar':
      if (
        !enabled(byId('right-tool-terminal')) ||
        !enabled(byId('right-tool-files'))
      )
        return 0;
      return byId('right-tool-browser') ? 253 : 2;
    case 'github': {
      if (!selected()) return 0;
      const panel = byId('chat-panel');
      const banner = byId('github-pr-error', panel);
      if (byId('chat-pr-banner')) return 253;
      if (!banner) return 0;
      if (
        [...panel.querySelectorAll('button,a,[role=button]')].some((action) =>
          /(?:connect|sign in|authorize).*github|github.*(?:connect|sign in|authorize)/i.test(
            text(action) + ' ' + (action.getAttribute('aria-label') ?? ''),
          ),
        )
      )
        return 253;
      if (
        text(banner).includes(
          'GitHub reads are unavailable in the Tauri development shell',
        )
      )
        return 2;
      if (banner.querySelector('button,a,input,[role=button]')) return 253;
      if (
        panel.querySelectorAll('[data-testid="github-pr-error"]').length !==
          1 ||
        banner.dataset.offlineDisconnected !== 'true' ||
        banner.getAttribute('role') !== 'status' ||
        banner.childElementCount !== 0 ||
        text(banner) !== 'no GitHub account connected' ||
        banner.querySelector('[hidden],[aria-hidden=true]')
      )
        return 254;
      for (let node = banner; node; node = node.parentElement)
        if (getComputedStyle(node).opacity === '0') return 254;
      return 1;
    }
    case 'project': {
      if (!click('menu', byId('add-project-button'))) return 0;
      const menu = byId('add-project');
      if (seen('close-menu')) return menu ? 0 : 1;
      if (!menu) return 0;
      if (
        !text(byId('project-clone-offline', menu)).includes(
          'Cloning is unavailable offline.',
        )
      )
        return 254;
      if (!seen('open-clone')) {
        if (!enabled(button(menu, '+ Add local repo'))) return 254;
        click('open-clone', button(menu, '+ Clone URL…'));
        return 0;
      }
      if (!seen('back-clone')) {
        if (
          !query('input[type=url]', menu)?.disabled ||
          !button(menu, 'Clone')?.disabled
        )
          return 253;
        click('back-clone', button(menu, 'Cancel'));
        return 0;
      }
      const local = button(menu, '+ Add local repo');
      if (!click('local', local) || !enabled(local)) return 0;
      if (text(menu).includes('invalid development shell request')) return 2;
      if (
        document.querySelectorAll('[data-testid="project-group"]').length !== 1
      )
        return 253;
      click('close-menu', byId('add-project-button'));
      return 0;
    }
    case 'branch':
      if (
        byId('add-project') ||
        !click('new', byId('project-new-workspace', project)) ||
        !click('main', main)
      )
        return 0;
      return form() ? (enabled(form()) ? 1 : 254) : 0;
    case 'location': {
      if (!dialog) return 0;
      const worktree = byId('location-worktree', dialog);
      const folder = byId('location-project', dialog);
      for (const id of ['location-project', 'location-worktree']) {
        const controls = dialog.querySelectorAll('[data-testid="' + id + '"]');
        if (controls.length > 1 || (controls.length && !visible(controls[0])))
          return 253;
      }
      if (!worktree && !folder) return form() ? 2 : 0;
      if (!enabled(folder) || !enabled(worktree)) return 254;
      if (!seen('choose-folder') && (!form() || !pressed(worktree))) return 0;
      if (!click('choose-folder', folder)) return 0;
      if (!seen('choose-tree') && !projectForm()) return 0;
      if (!click('choose-tree', worktree) || !pressed(worktree) || !main)
        return 0;
      if (!pressed(main) && !click('reselect-main', main)) return 0;
      return enabled(form()) && byId('worktree-name-input', dialog) ? 1 : 0;
    }
    case 'prs':
    case 'issues': {
      const pr = step === 'prs';
      const kind = pr ? 'pr' : 'issue';
      const key = step + '-open';
      if (seen('cancel')) {
        if (document.querySelector('[data-testid="new-workspace-dialog"]'))
          return 0;
        return seen('issues-absent') ? 2 : seen('issues-broken') ? 254 : 1;
      }
      if (!dialog) return 0;
      const done = (code) => {
        if (pr) return code;
        const cancel = button(dialog, 'Cancel');
        if (!enabled(cancel)) return 0;
        if (code === 2) mark('issues-absent');
        if (code === 254) mark('issues-broken');
        click('cancel', cancel);
        return 0;
      };
      const choice = byId('source-tab-' + kind, dialog);
      if (!seen(key)) {
        if (!seen('prs-open') && !form()) return 0;
        if (!choice) return done(2);
        if (!enabled(choice)) return done(254);
        click(key, choice);
        return 0;
      }
      const list = byId(kind + '-list', dialog);
      if (!list || choice?.getAttribute('aria-pressed') !== 'true') return 0;
      const filter = byId('source-filter', dialog);
      const notice = byId('offline-github-preview', dialog);
      const retry = button(byId('github-list-error', list), 'Retry preview');
      if (
        dialog.querySelector(
          'a[href],input[type=password],[data-testid=github-empty]',
        ) ||
        enabled(byId('create-workspace-submit', dialog)) ||
        [
          ...list.querySelectorAll(
            'button:not(:disabled),[role=button],input,textarea,select',
          ),
        ].some((item) => item !== retry)
      )
        return 253;
      if (text(list) === 'Loading…') return 0;
      if (
        !enabled(filter) ||
        !text(notice).startsWith('Offline GitHub preview. Sample data only.') ||
        notice.childElementCount !== 0 ||
        dialog.querySelector('[role=alert],[data-testid=github-list-error]') ||
        byId(pr ? 'issue-list' : 'pr-list', dialog)
      )
        return done(254);

      const all = pr
        ? [
            ['12', 'Improve offline search', '#12 · maple'],
            ['123', 'Update keyboard shortcuts', '#123'],
          ]
        : [
            ['21', 'Restore filter focus', '#21'],
            ['214', 'Document search tips', '#214'],
          ];
      // Controlled React inputs must receive an actual DOM input event. Wait
      // until the next poll to inspect the resulting list, even on reset.
      const cases = pr
        ? [
            ['', all],
            ['MAPLE', [all[0]]],
            ['#12', [all[0]]],
            ['#129', []],
            ['', all],
          ]
        : [
            ['', all],
            ['search', [all[1]]],
            ['no match', []],
            ['', all],
          ];
      const rows = [
        ...list.querySelectorAll('[data-testid="' + kind + '-item"]'),
      ];
      const painted = (item) => {
        if (!visible(item)) return false;
        for (let node = item; node; node = node.parentElement)
          if (getComputedStyle(node).opacity === '0') return false;
        return true;
      };
      if (!painted(notice) || !painted(filter) || !painted(choice))
        return done(254);
      for (let i = 0; i < cases.length; i++) {
        const checked = step + '-checked-' + i;
        if (seen(checked)) continue;
        const [value, expected] = cases[i];
        if (
          filter.value !== value ||
          rows.length !== expected.length ||
          (!rows.length &&
            (list.childElementCount !== 1 ||
              !painted(list.firstElementChild) ||
              list.firstElementChild.childElementCount !== 0)) ||
          (!rows.length &&
            text(list) !==
              (pr ? 'No matching open pull requests.' : 'No open issues.')) ||
          rows.some((row, j) => {
            const [number, title, meta] = expected[j];
            const labels = [...row.querySelectorAll('span')].filter(
              (span) => !span.childElementCount,
            );
            return (
              !row.disabled ||
              !painted(row) ||
              row.getAttribute('data-' + kind + '-number') !== number ||
              row.getAttribute('aria-pressed') !== 'false' ||
              labels.length !== 2 ||
              !labels.every(painted) ||
              text(labels[0]) !== title ||
              text(labels[1]) !== meta
            );
          })
        )
          return done(254);
        mark(checked);
        if (i + 1 === cases.length) return done(1);
        const view = document.defaultView;
        const setter = Object.getOwnPropertyDescriptor(
          view.HTMLInputElement.prototype,
          'value',
        ).set;
        setter.call(filter, cases[i + 1][0]);
        filter.dispatchEvent(new view.Event('input', { bubbles: true }));
        return 0;
      }
      return done(1);
    }
    case 'usage':
    case 'metrics': {
      const global = step === 'usage';
      const id = global ? 'usage-panel' : 'workspace-metrics-panel';
      const toggle = byId(global ? 'open-usage' : 'open-workspace-metrics');
      if (dialog || (!global && byId('usage-panel'))) return 0;

      // Do not collect the next observation behind a stale overlay. Record
      // only a fixed result category, and require an actual unmount.
      const closing = 'close-' + step;
      if (seen(closing)) {
        if (document.querySelector('[data-testid="' + id + '"]')) return 0;
        return seen(step + '-denied') ? 2 : seen(step + '-broken') ? 254 : 1;
      }
      if (!click(step, toggle)) return 0;
      const panel = byId(id);
      if (!panel) return 0;
      const surface = byId(global ? 'usage-overlay' : 'right-metrics-pane');
      const header = query('header', panel);
      const dashboard = byId('analytics-dashboard', panel);
      if (!dashboard) return 0;
      const control = (label) =>
        query('button[aria-label="' + label + '"]', header);
      const close = control('Close usage');
      const previous = control('Previous month');
      const next = control('Next month');
      const allowed = global ? [close, previous, next] : [];
      const alert = query('[role=alert]', dashboard);
      if (alert)
        allowed.push(query('button[aria-label="Retry overview"]', alert));
      if (
        [
          ...panel.querySelectorAll(
            'button,[role="button"],[role="tab"],[role="tablist"],select,input,textarea,a[href]',
          ),
        ].some((element) => !allowed.includes(element))
      )
        return 253;
      const status = text(query('[role=status]', dashboard));
      if (
        status === 'Analytics overview failed to load' &&
        text(alert).includes(unavailable)
      ) {
        mark(step + '-denied');
      } else if (status === 'Analytics overview loaded') {
        // The authenticated launch time stays private. During the first
        // pair timeout of a month the seed could belong to the prior month.
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        if (
          !Number.isFinite(now.getTime()) ||
          (global && now - start < 120_000)
        )
          return 252;
        const currentMonth = new Intl.DateTimeFormat(undefined, {
          month: 'long',
          year: 'numeric',
        })
          .format(now)
          .replace(/\s+/g, ' ');
        const correctHeader = global
          ? painted(query('h1', header)) === 'Usage' &&
            enabled(close) &&
            enabled(previous) &&
            next?.disabled &&
            [...(header?.querySelectorAll('span') ?? [])].some(
              (el) => painted(el) === currentMonth,
            )
          : selected() &&
            toggle?.getAttribute('aria-pressed') === 'true' &&
            [...(header?.querySelectorAll('p') ?? [])]
              .filter(visible)
              .map(painted)
              .join('|') === 'Development|Last 366 days';
        const count = global ? 4 : 3;
        const format = new Intl.NumberFormat().format;
        const card = (key) => byId('metric-' + key, dashboard);
        const turns = card('turns.total');
        const tokens = card('tokens.input');
        const period = 'table[aria-label="Previous-period comparison data"]';
        const row = query('tbody tr', query(period, dashboard));
        const values = [...(row?.querySelectorAll('td') ?? [])]
          .filter(visible)
          .map(painted);
        const periodMatches = global
          ? painted(query('th', row)) === 'Turns' &&
            values.slice(1).join(',') ===
              [format(4), format(0), '+' + format(4)].join(',')
          : !dashboard.querySelector(period) &&
            !text(dashboard).includes('Previous-period comparison');
        if (
          !surface?.contains(panel) ||
          !correctHeader ||
          panel.querySelector(
            '[role=alert],[role=progressbar],[aria-busy=true],progress,.animate-spin',
          ) ||
          panel.querySelectorAll('[role=status]').length !== 1 ||
          /Loading (local )?analytics|No eligible turns/i.test(text(panel)) ||
          ![...dashboard.querySelectorAll('p')].some((el) =>
            /synthetic.*read.only/i.test(painted(el)),
          ) ||
          painted(query('p', turns)) !== format(count) ||
          painted(query('span', turns)) !== 'Measured' ||
          painted(query('p', tokens)) !== format(global ? 600 : 150) ||
          painted(query('span', tokens)) !== 'Measured' ||
          ![...(tokens?.querySelectorAll('p') ?? [])].some(
            (el) =>
              visible(el) &&
              painted(el) ===
                (global
                  ? '3 of 4 observed · 75% coverage'
                  : '2 of 3 observed · 67% coverage'),
          ) ||
          painted(query('p', card('tokens.cache_write'))) !== 'Unavailable' ||
          !periodMatches
        )
          mark(step + '-broken');
      } else return 0;
      click(
        closing,
        global ? query('button[aria-label="Close usage"]', panel) : toggle,
      );
      return 0;
    }
    case 'agents': {
      if (!click('settings', byId('open-settings'))) return 0;
      const section = nav(step);
      if (!section) return 0;
      const tab = (provider) => byId('agent-tab-' + provider, section);
      const shown = (el) => enabled(el) && rendered(el);
      if (
        !shown(byId('setting-input-agent.mode', section)) ||
        !shown(byId('setting-input-agent.defaultHarness', section)) ||
        !shown(tab('claude_code')) ||
        !shown(tab('codex')) ||
        section.querySelector(
          'input[type=password], [data-testid="agent-auth-login"], [data-testid="setting-input-agent.claudeChromeEnabled"]',
        )
      )
        return 253;
      const panel = byId('offline-agent-panel', section);
      if (!panel) {
        // A hidden, incomplete or failed simulator cannot claim the earlier restriction.
        if (
          section.querySelector(
            '[data-testid^="offline-agent-"], [data-testid^="agent-auth-"], [data-testid^="disposable-agent-"]',
          ) ||
          text(section).includes('Offline simulation') ||
          seen('agents-0')
        )
          return 253;
        return [...section.querySelectorAll('p')].some((el) =>
          painted(el).includes(
            'Agent execution and account setup are unavailable.',
          ),
        )
          ? 2
          : 253;
      }
      const card = (method) => byId('agent-auth-' + method, panel);
      const control = (name) => byId('offline-agent-' + name, panel);
      if (
        painted(query('h2', panel)) !==
          'Offline simulation · No real account is connected' ||
        panel.querySelector(
          'input,textarea,select,[contenteditable],[role=textbox],a',
        ) ||
        !shown(card('cli')) ||
        !shown(card('api_key')) ||
        section.querySelectorAll('[data-testid^="agent-auth-"]').length !== 2 ||
        section.querySelectorAll('[data-testid="offline-agent-panel"]')
          .length !== 1
      )
        return 253;
      if (panel.dataset.busy === 'true') return 0;
      if (
        painted(control('status')) ===
          'Status unavailable. Refresh to try again.' &&
        shown(control('refresh')) &&
        painted(control('refresh')) === 'Retry'
      )
        return 254;

      // Each row checks the settled screen before performing ONE visible click.
      // Rust separately verifies the exact broker trace, including refreshes
      // where the visible status does not change and no write is expected.
      const claude = 'claude_code';
      const codex = 'codex';
      const cli = 'cli';
      const key = 'api_key';
      const steps = [
        [claude, 0, cli, 'begin'],
        [claude, 0, cli, 'cancel'],
        [claude, 0, cli, 'refresh'],
        [claude, 0, cli, 'begin'],
        [claude, 0, cli, 'complete'],
        [claude, 1, cli, key],
        [claude, 1, key, 'configure'],
        [claude, 2, key, 'refresh'],
        [claude, 2, key, codex],
        [codex, 0, key, cli],
        [codex, 0, cli, 'begin'],
        [codex, 0, cli, 'complete'],
        [codex, 1, cli, key],
        [codex, 1, key, 'configure'],
        [codex, 2, key, 'refresh'],
        [codex, 2, key, claude],
        [claude, 2, key, 'remove'],
        [claude, 3, cli, 'disconnect'],
        [claude, 4, cli, codex],
        [codex, 2, key, 'remove'],
        [codex, 3, cli, 'disconnect'],
        [codex, 4, cli, 'refresh'],
        [codex, 4, cli],
      ];
      const index = steps.findIndex((_, i) => !seen('agents-' + i));
      if (index < 0) return 253;
      const [provider, revision, choice, action] = steps[index];
      const current = ['none', cli, key, cli, 'none'][revision];
      const pending = action === 'cancel' || action === 'complete';
      const status = pending
        ? 'CLI setup pending'
        : current === key
          ? 'Connected · API key'
          : current === cli
            ? 'Connected · CLI'
            : 'Disconnected';
      if (
        !pressed(tab(provider)) ||
        pressed(tab(provider === claude ? codex : claude)) ||
        panel.dataset.busy !== 'false' ||
        panel.dataset.provider !== provider ||
        panel.dataset.revision !== String(revision) ||
        panel.dataset.pending !== String(pending) ||
        panel.dataset.current !== current ||
        painted(control('status')) !== status ||
        (pending && (!shown(control('cancel')) || !shown(control('complete'))))
      )
        return 253;
      for (const method of [cli, key]) {
        const el = card(method);
        const labels = [...el.querySelectorAll('span')].map(painted);
        if (
          labels.length !== 2 ||
          !labels[1] ||
          labels[0].toLowerCase() !== (method === cli ? 'cli' : 'api key') ||
          pressed(el) !== (choice === method) ||
          el.dataset.selected !== String(choice === method) ||
          (labels[1] === 'Current') !== (current === method)
        )
          return 253;
      }
      if (!action) return 1;
      const target =
        action === claude || action === codex
          ? tab(action)
          : action === cli || action === key
            ? card(action)
            : control(action);
      if (!shown(target) || !text(target)) return 253;
      click('agents-' + index, target);
      return 0;
    }
    case 'environment':
    case 'environment-correct': {
      // Drive one visible control per poll. Native code verifies the accepted
      // trace at the invalid draft and again after the final empty refresh.
      const key = (i) => 'environment-action-' + i;
      const variable = [1, 2];
      const original = [1, [1, 2], [1, 2]];
      const edited = [2, [3, 2], [1]];
      const states = [
        [],
        [[1, 1]],
        [variable],
        [variable, original],
        [variable, edited],
        [null, edited],
        [],
      ];
      const actions = [];
      const add = (revision, phase, snapshot, target, value, reveal) =>
        actions.push({ revision, phase, snapshot, target, value, reveal });
      const ready = (revision, target, value, reveal) =>
        add(revision, 'ready', states[revision], target, value, reveal);
      const dirty = (revision, snapshot, target, value) =>
        add(revision, 'dirty', snapshot, target, value);
      const save = (revision, cancel = false) => {
        const draft = states[revision + 1];
        dirty(revision, draft, 'environment-save');
        add(
          revision,
          'pending',
          draft,
          cancel ? 'environment-cancel' : 'environment-confirm',
        );
        ready(
          cancel ? revision : revision + 1,
          revision === 3 ? 'leave' : 'environment-refresh',
        );
      };
      for (const cancel of [true, false]) {
        ready(0, 'env-add');
        dirty(0, [[0, 1]], 'env-key-0', 1);
        save(0, cancel);
      }
      ready(1, 'env-reveal-0');
      ready(1, 'env-reveal-0', undefined, 'env');
      ready(1, 'env-value-0', 2);
      save(1);
      ready(2, 'mcp-add');
      const server = (args, names, target, value) =>
        dirty(2, [variable, [1, args, names]], target, value);
      server([], [], 'mcp-arg-add-0');
      server([0], [], 'mcp-arg-0-0', 1);
      server([1], [], 'mcp-arg-add-0');
      server([1, 0], [], 'mcp-arg-0-1', 2);
      server([1, 2], [], 'mcp-env-add-0');
      server([1, 2], [0], 'mcp-env-key-0-0', 1);
      server([1, 2], [1], 'mcp-env-add-0');
      server([1, 2], [1, 0], 'mcp-env-key-0-1', 1);
      const duplicate = actions.length;
      server([1, 2], [1, 1], 'mcp-env-key-0-1', 2);
      save(2);
      ready(3, 'mcp-env-reveal-0-0');
      ready(3, 'mcp-name-0', 2, 'nested');
      dirty(3, [variable, [2, [1, 2], [1, 2]]], 'mcp-arg-0-0', 3);
      dirty(3, [variable, [2, [3, 2], [1, 2]]], 'mcp-env-remove-0-1');
      save(3);
      ready(4, 'reopen');
      ready(4, 'env-remove-0');
      save(4);
      ready(5, 'mcp-remove-0');
      save(5);
      ready(6);
      const index = actions.findIndex((_, i) => !seen(key(i)));
      if (
        index < 0 ||
        (step === 'environment-correct' ? index < duplicate : index > duplicate)
      )
        return 253;
      const { revision, phase, snapshot, target, value, reveal } =
        actions[index];
      const actionable = (el) =>
        enabled(el) &&
        visible(el) &&
        rendered(el) &&
        !el.matches(':disabled') &&
        getComputedStyle(el).pointerEvents !== 'none';
      if (target === 'reopen') {
        const tab = byId('settings-nav-environment', overlay);
        if (
          !byId('settings-section-appearance', overlay) ||
          overlay.querySelector('[data-testid="offline-environment"]') ||
          !actionable(tab)
        )
          return 253;
        click(key(index), tab);
        return 0;
      }
      const section = nav('environment');
      if (!section) return 0;
      if (
        overlay.querySelectorAll('[data-testid="settings-section-environment"]')
          .length !== 1 ||
        section.querySelector(
          'input,textarea,a,[contenteditable],[role=textbox],[data-testid^="scripts-"],[data-testid^="mcp-command-"],[data-testid="mcp-add-playwright"]',
        )
      )
        return 253;
      const panel = byId('offline-environment', section);
      if (!panel) {
        const note =
          'Environment variables, scripts, and MCP configuration are unavailable in this test session.';
        return index === 0 &&
          !section.querySelector('select,button,[data-testid],[role=button]') &&
          label(query('p', section)) === note
          ? 2
          : 253;
      }
      const editor = byId('run-script-editor', section);
      const ids = [...section.querySelectorAll('[data-testid]')].map(
        (el) => el.dataset.testid,
      );
      if (
        !editor?.contains(panel) ||
        new Set(ids).size !== ids.length ||
        !rendered(panel) ||
        label(query('h3', panel)) !== 'Offline configuration simulation' ||
        label(query('p', panel)) !==
          'Samples are discarded on quit. They never run or affect your projects.'
      )
        return 253;
      const control = (id) => byId(id, panel);
      const state = panel.dataset.state;
      if (['loading', 'preparing', 'saving', 'cancelling'].includes(state))
        return 0;
      if (state === 'error' && actionable(control('environment-retry')))
        return 254;
      if (state !== phase || panel.dataset.revision !== String(revision))
        return 253;
      if (
        label(query('legend', control('env-editor'))) !==
          'Environment variables' ||
        label(query('legend', control('mcp-editor'))) !== 'MCP servers' ||
        label(control('environment-cancel')) !== 'Cancel' ||
        label(control('environment-refresh')) !== 'Refresh' ||
        label(control('environment-reset')) !== 'Reset' ||
        (phase === 'pending'
          ? label(control('environment-confirm')) !== 'Confirm Save'
          : label(control('environment-save')) !== 'Save')
      )
        return 253;
      const [pair, definition] = snapshot;
      const [choice, args = [], keys = []] = definition ?? [];
      // No additional action may hide beside or inside the sample editors.
      const buttons = new Set([
        'env-add',
        'mcp-add',
        'environment-refresh',
        'environment-reset',
        'environment-cancel',
        phase === 'pending' ? 'environment-confirm' : 'environment-save',
      ]);
      if (pair) {
        buttons.add('env-reveal-0');
        buttons.add('env-remove-0');
      }
      if (definition) {
        buttons.add('mcp-remove-0');
        buttons.add('mcp-arg-add-0');
        buttons.add('mcp-env-add-0');
        args.forEach((_, i) => buttons.add('mcp-arg-remove-0-' + i));
        keys.forEach((_, i) => {
          buttons.add('mcp-env-remove-0-' + i);
          buttons.add('mcp-env-reveal-0-' + i);
        });
      }
      for (const el of section.querySelectorAll('button,[role=button]')) {
        if (
          !panel.contains(el) ||
          !el.matches('button') ||
          !rendered(el) ||
          !visible(el) ||
          !buttons.delete(el.dataset.testid)
        )
          return 253;
      }
      if (buttons.size) return 253;
      const selections = new Map();
      const expectPair = (kind, suffix, name, id, visibleValue) => {
        selections.set(kind + '-key-' + suffix, [name, 0, 4]);
        selections.set(kind + '-value-' + suffix, [id, 1, 3]);
        const toggle = control(kind + '-reveal-' + suffix);
        return (
          label(control(kind + '-sample-' + suffix)) ===
            (visibleValue ? 'Amber' : '••••') &&
          label(toggle) === (visibleValue ? 'Hide' : 'Reveal') &&
          pressed(toggle) === visibleValue
        );
      };
      if (pair && !expectPair('env', '0', pair[0], pair[1], reveal === 'env'))
        return 253;
      if (definition) {
        selections.set('mcp-name-0', [choice, 1, 2]);
        args.forEach((id, i) => selections.set('mcp-arg-0-' + i, [id, 0, 3]));
        if (
          !keys.every((id, i) =>
            expectPair(
              'mcp-env',
              '0-' + i,
              id,
              1,
              i === 0 && reveal === 'nested',
            ),
          )
        )
          return 253;
      }
      if (
        section.querySelectorAll('select').length !== selections.size ||
        section.querySelectorAll('[data-testid^="env-row-"]').length !==
          Number(!!pair) ||
        section.querySelectorAll('[data-testid^="mcp-row-"]').length !==
          Number(!!definition) ||
        section.querySelectorAll('[data-testid^="mcp-env-row-"]').length !==
          keys.length ||
        !['env-add', 'mcp-add'].every((id) => {
          const el = control(id);
          return (
            el &&
            rendered(el) &&
            el.matches('button') &&
            label(el) ===
              (id === 'env-add' ? '+ Add variable' : '+ Add MCP server') &&
            (phase !== 'ready' || actionable(el))
          );
        })
      )
        return 253;
      for (const [id, [selected, min, max]] of selections) {
        const el = control(id);
        const options = id.startsWith('mcp-name-')
          ? ['Server A', 'Server B']
          : id.startsWith('mcp-arg-')
            ? ['Empty argument', 'First', 'Second', 'Third']
            : id.includes('-value-')
              ? ['Value 1', 'Value 2', 'Value 3']
              : ['Skip name', 'Sample A', 'Sample B', 'Sample C', 'Sample D'];
        if (
          !el?.matches('select') ||
          !rendered(el) ||
          el.multiple ||
          el.value !== String(selected) ||
          el.options.length !== max - min + 1 ||
          ![...el.options].every(
            (option, i) =>
              option.value === String(i + min) &&
              text(option) === options[i] &&
              option.label === options[i] &&
              !option.hasAttribute('aria-label') &&
              !option.hasAttribute('title') &&
              !option.disabled &&
              !option.hidden,
          )
        )
          return 253;
      }
      const error = control('mcp-env-error-0');
      if (index === duplicate) {
        if (
          !painted(error).includes('Duplicate variable names') ||
          !control('environment-save')?.disabled ||
          !actionable(control(target))
        )
          return 253;
        if (step === 'environment') return 3;
      } else if (error) return 253;
      if (!target) return 1;
      const el =
        target === 'leave'
          ? byId('settings-nav-appearance', overlay)
          : control(target);
      if (!actionable(el)) return 253;
      if (value !== undefined) {
        if (!el.matches('select')) return 253;
        mark(key(index));
        el.value = String(value);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        if (!el.matches('button') || !text(el)) return 253;
        click(key(index), el);
      }
      return 0;
    }
    case 'integrations':
    case 'integrations-finish': {
      // One visible action per poll. Refresh counts are per mount so the UI
      // must visibly settle after both explicit and post-publication checks.
      // Rust independently inspects the accepted trace at the two checkpoints.
      const actions = [
        [0, 0, 0, 'refresh'],
        [0, 0, 1, 'sample', 1],
        [1, 1, 1, 'sample', 0],
        [2, 0, 1, 'begin'],
        [2, 0, 1, 'cancel'],
        [2, 0, 1, 'refresh'],
        [2, 0, 2, 'begin'],
        [2, 0, 2, 'complete'],
        [3, 4, 3, 'leave'],
        [3, 4, 3, 'reopen'],
        [3, 4, 0, 'begin'],
        [3, 4, 0, 'cancel'],
        [3, 4, 0, 'begin'],
        [3, 4, 0, 'complete'],
        [4, 4, 1, 'logout'],
        [5, 0, 2, 'leave'],
        [5, 0, 2, 'reopen'],
        [5, 0, 0],
      ];
      const checkpoint = 6;
      const key = (i) => 'integrations-action-' + i;
      const index = actions.findIndex((_, i) => !seen(key(i)));
      if (
        index < 0 ||
        (step === 'integrations' ? index > checkpoint : index < checkpoint) ||
        !overlay ||
        !byId('settings-disposable-notice', overlay) ||
        byId('settings-error', overlay)
      )
        return 253;
      const [revision, status, refreshes, target, value] = actions[index];
      const actionable = (el) =>
        enabled(el) &&
        visible(el) &&
        rendered(el) &&
        el.tabIndex >= 0 &&
        !el.matches(':disabled') &&
        getComputedStyle(el).pointerEvents !== 'none';
      const count = (id) =>
        document.querySelectorAll('[data-testid="' + id + '"]').length;
      const navigate = (name, action) => {
        const id = 'settings-nav-' + name;
        const tab = byId(id, overlay);
        if (
          count(id) !== 1 ||
          !tab?.matches('button') ||
          !actionable(tab) ||
          text(tab) !== (name === 'general' ? 'General' : 'Integrations')
        )
          return 253;
        click(action, tab);
        return 0;
      };
      const sectionId = 'settings-section-integrations';
      const panelId = 'offline-integrations';
      if (target === 'reopen') {
        if (
          !byId('settings-section-general', overlay) ||
          count(sectionId) ||
          count(panelId)
        )
          return 253;
        return navigate('integrations', key(index));
      }

      const section = byId(sectionId, overlay);
      if (!section && !index && !count(sectionId) && !count(panelId))
        return navigate('integrations', 'integrations-open');
      if (
        !section ||
        !rendered(section) ||
        count(sectionId) !== 1 ||
        count(panelId) > 1 ||
        label(query('h1', section)) !== 'Integrations'
      )
        return 253;

      // Check even hidden nodes. A second control, a terminal or a link
      // anywhere in this section invalidates the observation.
      const elements = [...section.querySelectorAll('*')];
      if (
        elements.some(
          (el) =>
            !el.matches(
              'h1,h2,h3,p,strong,div,label,span,select,option,button',
            ) ||
            el.matches(
              '[href],[src],[contenteditable],[tabindex],[inert],[hidden],[aria-hidden],[aria-label]:not(select),[aria-labelledby],[title],.xterm,[role]:not([role=status],[role=alert])',
            ) ||
            [...el.attributes].some((attr) => attr.name.startsWith('on')),
        )
      )
        return 253;
      const panel = byId(panelId, section);
      if (!panel) {
        const denial =
          'GitHub and Jira account management is unavailable in this test session.';
        return index === 0 &&
          !count(panelId) &&
          elements.map((el) => el.localName).join() === 'h1,div,p' &&
          label(query('p', section)) === denial &&
          text(section) === 'Integrations' + denial
          ? 2
          : 253;
      }
      const warning =
        'No real account is connected. Samples are discarded on quit.';
      const restriction =
        'GitHub account management is unavailable in this test session.';
      if (
        !rendered(panel) ||
        label(query('h2', panel)) !== 'Offline integration simulation' ||
        label(query('h3', panel)) !== 'Jira Cloud' ||
        label(query('p', panel)) !== warning ||
        label(panel.lastElementChild) !== restriction ||
        elements.some(
          (el) =>
            el !== panel &&
            !panel.contains(el) &&
            el !== panel.parentElement &&
            el !== section.firstElementChild,
        )
      )
        return 253;

      const control = (name) => byId('integrations-' + name, panel);
      const state = panel.dataset.state;
      const buttons = [...section.querySelectorAll('button')];
      const choices = [
        'Installed and signed out',
        'Missing',
        'Unsupported site',
        'Inspection failure',
      ];
      const sample = control('sample');
      const ids = elements.filter((el) => el.hasAttribute('data-testid'));
      if (
        ids.length !== 1 + buttons.length + Number(!!sample) ||
        ids.some((el) => count(el.dataset.testid) !== 1) ||
        buttons.some(
          (el) =>
            el.type !== 'button' ||
            !panel.contains(el) ||
            !['refresh', 'begin', 'cancel', 'complete', 'logout', 'retry'].some(
              (name) => el === control(name),
            ),
        ) ||
        section.querySelectorAll('select').length !== Number(!!sample) ||
        section.querySelectorAll('option').length !==
          (sample ? choices.length : 0) ||
        (sample &&
          (!sample.matches('select') ||
            sample.multiple ||
            !readable(sample) ||
            sample.getAttribute('aria-label') !== 'CLI sample' ||
            label(query('span', panel)) !== 'CLI sample' ||
            choices.some((choice, i) => {
              const option = sample.options[i];
              return (
                !option ||
                option.disabled ||
                option.value !== String(i) ||
                !readable(option) ||
                option.label !== choice ||
                text(option) !== choice
              );
            })))
      )
        return 253;
      if (state === 'busy' || state === 'loading') return 0;
      if (state === 'error' && actionable(control('retry'))) return 254;

      const pending = target === 'complete' || target === 'cancel';
      const connected = status === 4;
      const missing = status === 1;
      if (
        state !== (pending ? 'pending' : 'ready') ||
        panel.dataset.revision !== String(revision) ||
        panel.dataset.status !== String(status) ||
        panel.dataset.refreshes !== String(refreshes)
      )
        return 254;
      const lines = [
        connected ? 'Connected' : 'Not connected',
        ...(connected
          ? ['Active site only', 'Sample site']
          : [
              missing
                ? 'The simulated CLI is missing. Choose Installed and signed out to simulate installation.'
                : 'The simulated CLI is installed and signed out.',
            ]),
        ...(pending
          ? ['Simulated sign-in pending. Finish or cancel this attempt.']
          : []),
      ];
      const expected = [['refresh', 'Refresh', pending]];
      if (pending)
        expected.push(
          ['complete', 'Finish', false],
          ['cancel', 'Cancel', false],
        );
      else if (!missing) {
        expected.push([
          'begin',
          connected ? 'Simulate Sign in again' : 'Simulate Sign in',
          false,
        ]);
        if (connected) expected.push(['logout', 'Simulate Log out', false]);
      }
      const statusBox = query('[role=status]', panel);
      if (
        !statusBox ||
        section.querySelectorAll('[role]').length !== 1 ||
        lines.length !== statusBox.children.length ||
        lines.some((line, i) => label(statusBox.children[i]) !== line) ||
        buttons.length !== expected.length ||
        !!sample === connected ||
        (sample && sample.value !== String(status))
      )
        return 253;
      const exactText = [
        'Integrations',
        'Offline integration simulation',
        warning,
        'Jira Cloud',
        'Refresh',
        ...lines,
        ...(connected ? [] : ['CLI sample', ...choices]),
        ...expected.slice(1).map(([, caption]) => caption),
        restriction,
      ].join('');
      if (text(section) !== exactText) return 253;
      const check = (el, disabled) =>
        visible(el) &&
        rendered(el) &&
        (disabled ? el.disabled : actionable(el));
      if (
        expected.some(
          ([name, caption, disabled]) =>
            label(control(name)) !== caption || !check(control(name), disabled),
        ) ||
        (sample && !check(sample, pending))
      )
        return 254;
      if (step === 'integrations' && index === checkpoint) return 3;
      if (!target) return 1;
      if (target === 'leave') return navigate('general', key(index));
      if (target === 'sample') {
        mark(key(index));
        sample.value = String(value);
        sample.dispatchEvent(new Event('change', { bubbles: true }));
      } else click(key(index), control(target));
      return 0;
    }
    case 'save':
    case 'theme': {
      if (step === 'theme' && !click('settings', byId('open-settings')))
        return 0;
      const section = nav('appearance');
      if (!section) return 0;
      const theme = byId('setting-input-appearance.theme', section);
      if (!enabled(theme)) return 0;
      if (step === 'save' && !seen('saved')) {
        if (theme.value === 'light') return 255;
        mark('saved');
        theme.value = 'light';
        theme.dispatchEvent(new Event('change', { bubbles: true }));
        return 0;
      }
      if (
        theme.value !== 'light' ||
        document.documentElement.dataset.theme !== 'light' ||
        byId('provenance-badge', byId('setting-row-appearance.theme', section))
          ?.dataset.layer !== 'user'
      )
        return 0;
      if (step === 'theme') {
        const close = byId('settings-close', overlay);
        if (!enabled(close)) return 0;
        click('close-settings', close);
      }
      return 1;
    }
    case 'chat':
    case 'chat-submit':
    case 'chat-restored': {
      if (overlay) return 0;
      if (!selected()) {
        click('reselect', select);
        return 0;
      }
      const panel = byId('chat-panel');
      if (
        byId('chat-fixture-error', panel) ||
        byId('chat-fixture-refresh', panel)
      )
        return 254;
      const tabs = byId('center-tabs', panel);
      if (!tabs || !byId('github-pr-error', panel)) return 0;
      const input = byId('composer-input', panel);
      const model = byId('composer-model', panel);
      if (input || model)
        return step === 'chat' &&
          input?.disabled &&
          model?.disabled &&
          !byId('chat-tab', tabs) &&
          !byId('chat-context-tab', tabs)
          ? 2
          : 253;
      const el = (name) => byId('chat-fixture-' + name, panel);
      const editor = el('prompt');
      const transcript = el('transcript');
      if (!editor || !transcript) return 0;
      if (
        label(el('notice')) !== 'Offline simulated chat' ||
        el('resume') ||
        el('fork') ||
        el('clear')
      )
        return 253;
      const allTabs = tabs.querySelectorAll('[role="tab"]');
      const tab = allTabs[0];
      if (
        allTabs.length !== 1 ||
        !visible(tab) ||
        tab.getAttribute('aria-selected') !== 'true'
      )
        return 0;
      const titles = tab.querySelectorAll('button');
      const title =
        titles.length === 1 && text(tab) === text(titles[0])
          ? label(titles[0])
          : '';
      const prompt = 'Synthetic comparison';
      const answer = 'Development offline reply ready.';
      const turns = transcript.querySelectorAll('[data-testid="turn"]');
      const turn = turns[0];
      const editable = enabled(editor) && !editor.readOnly;
      if (step === 'chat')
        return editable &&
          !editor.value &&
          el('empty') &&
          !turn &&
          title === 'Untitled'
          ? 1
          : 0;
      // Read each painted message separately. Hidden text, tab suffixes and
      // a placeholder containing a prefix cannot establish a streamed reply.
      const message = (id) => {
        const blocks = transcript.querySelectorAll(
          '[data-testid="' + id + '"]',
        );
        const block = blocks[0];
        if (blocks.length !== 1 || !turn?.contains(block) || !visible(block))
          return '';
        const paragraphs = block.querySelectorAll('p');
        const value = paragraphs.length === 1 ? label(paragraphs[0]) : '';
        if (id === 'chat-text') {
          const responses = turn.querySelectorAll('[id^="turn-response-"]');
          if (
            responses.length !== 1 ||
            !responses[0].contains(block) ||
            text(responses[0]) !== value ||
            turn.querySelectorAll('p').length !== 2
          )
            return '';
        }
        return value === text(block) ? value : '';
      };
      const userText = message('chat-user-message-bubble');
      const replyText = message('chat-text');
      if (step === 'chat-submit') {
        if (!seen('chat-input')) {
          if (!editable || turn || editor.value) return 253;
          mark('chat-input');
          Object.getOwnPropertyDescriptor(
            HTMLTextAreaElement.prototype,
            'value',
          ).set.call(editor, prompt);
          editor.dispatchEvent(new Event('input', { bubbles: true }));
          return 0;
        }
        if (!seen('chat-send')) {
          if (editor.value !== prompt || !editable || turn) return 253;
          click('chat-send', el('send'));
          return 0;
        }
        if (
          el('stop') &&
          visible(turn) &&
          turns.length === 1 &&
          turn.dataset.status === 'streaming' &&
          userText === prompt &&
          ['Development offline', 'Development offline reply'].includes(
            replyText,
          ) &&
          !seen('chat-partial')
        )
          mark('chat-partial');
      }
      if (
        !editable ||
        !el('send') ||
        !visible(turn) ||
        turn.dataset.status !== 'completed'
      )
        return 0;
      if (step === 'chat-submit' && !seen('chat-partial')) return 252;
      return turns.length === 1 &&
        !editor.value &&
        title === prompt &&
        text(turn).split(prompt).length === 2 &&
        text(turn).split(answer).length === 2 &&
        userText === prompt &&
        replyText === answer
        ? 1
        : 254;
    }
    default:
      return 255;
  }
}

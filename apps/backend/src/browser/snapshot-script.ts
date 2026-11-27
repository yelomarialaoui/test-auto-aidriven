/**
 * Runs inside the page. It is fixed, reviewed code (never LLM-generated):
 * it lists visible interactive elements with their accessible role/name and
 * stamps each one with a `data-ai-ref` attribute the tools can target.
 */
export const COLLECT_ELEMENTS_SCRIPT = `(() => {
  const MAX_ELEMENTS = 150;
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const textOf = (el) => norm(el.innerText || el.textContent || '').slice(0, 120);

  const roleOf = (el) => {
    const explicit = (el.getAttribute('role') || '').split(' ')[0];
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : 'generic';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea' || el.isContentEditable) return 'textbox';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      return 'textbox';
    }
    if (/^h[1-6]$/.test(tag)) return 'heading';
    return 'generic';
  };

  const labelText = (el) => {
    if (el.id) {
      const label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (label) return norm(label.innerText);
    }
    const wrapper = el.closest('label');
    return wrapper ? norm(wrapper.innerText) : '';
  };

  const nameOf = (el) => {
    const aria = norm(el.getAttribute('aria-label'));
    if (aria) return aria;
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const joined = labelledBy.split(/\\s+/)
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .map((node) => norm(node.innerText || node.textContent))
        .join(' ');
      if (joined) return joined;
    }
    const label = labelText(el);
    if (label) return label;
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes((el.type || '').toLowerCase())) {
      return norm(el.value);
    }
    const text = textOf(el);
    if (text) return text;
    const icon = el.querySelector('svg-icon-sprite[src]');
    if (icon) return norm(icon.getAttribute('src'));
    return norm(el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('name') || '');
  };

  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && parseFloat(style.opacity) > 0;
  };

  const SELECTOR = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea', 'summary',
    '[contenteditable="true"]', '[role="button"]', '[role="link"]', '[role="checkbox"]',
    '[role="radio"]', '[role="tab"]', 'label:has(input[type="checkbox"])', 'label:has(input[type="radio"])', '[role="menuitem"]', '[role="switch"]', '[role="combobox"]',
    '[role="textbox"]', '[role="option"]', '[role="slider"]', '[tabindex]:not([tabindex="-1"])',
    'h1', 'h2', 'h3', 'h4', '[role="heading"]', '[role="dialog"]', '[role="alert"]', '[role="status"]'
  ].join(',');

  document.querySelectorAll('[data-ai-ref]').forEach((el) => el.removeAttribute('data-ai-ref'));
  document.querySelectorAll('[data-ai-icon-toggle]').forEach((el) => el.removeAttribute('data-ai-icon-toggle'));

  // Icon-only controls (e.g. a <div> with an SVG sprite and a pointer cursor) have no
  // native role. Keep the outermost one so the agent can still target it.
  // Hover-menu triggers are plain text (e.g. a nav title) whose sibling links are hidden
  // until the mouse moves over them. Keeping the trigger lets the agent hover it.
  const isMenuTrigger = (el) => {
    if (!el.parentElement || el.querySelector(SELECTOR)) return false;
    if (norm(el.textContent).length === 0 || norm(el.textContent).length > 60) return false;
    return Array.from(el.parentElement.querySelectorAll('a[href]'))
      .some((link) => !el.contains(link) && !isVisible(link));
  };

  const isIconToggle = (el) => {
    const text = norm(el.innerText || el.textContent);
    return getComputedStyle(el).cursor === 'pointer'
      && el.querySelector('img, svg') !== null
      && text.length > 0 && text.length <= 200
      && !!el.parentElement && getComputedStyle(el.parentElement).cursor !== 'pointer';
  };

  const isCandidate = (el) => {
    if (el.matches(SELECTOR)) return true;
    if (isMenuTrigger(el)) return true;
    if (isIconToggle(el)) return true;
    return getComputedStyle(el).cursor === 'pointer'
      && el.querySelector('svg') !== null
      && !(el.parentElement && el.parentElement.closest('[data-ai-ref]'));
  };

  const elements = [];
  let count = 0;
  let truncated = false;
  // Refs follow DOM order so a page keeps the same refs while a dialog opens or closes.
  // Only when the limit is exceeded are non-dialog elements dropped (from the end); open dialogs always stay.
  const inDialog = (el) => el.closest('[role="dialog"], [aria-modal="true"], dialog[open], .modal.show') !== null;
  // Unnamed generic matches of the interactive selector carry no information for the agent.
  const isNoise = (el) => el.matches(SELECTOR) && roleOf(el) === 'generic' && nameOf(el) === ''
    && !isMenuTrigger(el) && !isIconToggle(el);
  const candidates = Array.from(document.querySelectorAll('body *'))
    .filter((el) => isCandidate(el) && isVisible(el) && !isNoise(el));
  const dialogCount = candidates.filter(inDialog).length;
  let outsideBudget = Math.max(0, MAX_ELEMENTS - dialogCount);
  const selected = candidates.filter((el) => {
    if (inDialog(el)) return true;
    if (outsideBudget > 0) { outsideBudget -= 1; return true; }
    truncated = true;
    return false;
  });
  for (const el of selected) {
    count += 1;
    const ref = 'e' + count;
    el.setAttribute('data-ai-ref', ref);
    if (isIconToggle(el)) el.setAttribute('data-ai-icon-toggle', '');

    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const name = nameOf(el).slice(0, 120);
    const text = textOf(el);
    const entry = {
      ref,
      role: roleOf(el),
      name,
      tag,
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
    };
    if (type) entry.type = type;
    if (text && text !== name) entry.text = text;
    if (el.getAttribute('placeholder')) entry.placeholder = el.getAttribute('placeholder');
    if (tag === 'select') {
      entry.value = norm(el.selectedOptions[0] ? el.selectedOptions[0].text : '');
      entry.options = Array.from(el.options).slice(0, 30).map((option) => norm(option.text));
    } else if (tag === 'input' && type === 'password') {
      entry.value = el.value ? '[hidden]' : '';
    } else if (tag === 'input' || tag === 'textarea') {
      if (!['button', 'submit', 'reset', 'image', 'checkbox', 'radio'].includes(type)) {
        entry.value = norm(el.value).slice(0, 80);
      }
    }
    if (type === 'checkbox' || type === 'radio') entry.checked = el.checked === true;
    elements.push(entry);
  }

  return {
    url: location.href,
    title: document.title,
    elements,
    truncated,
    bodyText: norm(document.body ? document.body.innerText : '').slice(0, 2000)
  };
})()`;

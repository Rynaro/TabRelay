// options.js — tiny options surface: remap shortcut, view + clear per-origin
// memory. Reads/writes storage.local directly (no stateful races with
// background.js here — clearing `origins` is a simple overwrite, and
// background.js never reads the whole `origins` map without keying off a
// fresh hostname lookup first).

async function renderOrigins() {
  const { origins } = await browser.storage.local.get({ origins: {} });
  const container = document.getElementById('origin-list');
  const entries = Object.entries(origins);

  if (entries.length === 0) {
    container.textContent = 'No remembered origins yet.';
    return;
  }

  function cell(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  const table = document.createElement('table');
  const headerRow = document.createElement('tr');
  ['Origin', 'Shape', 'Last used'].forEach((label) => headerRow.appendChild(cell('th', label)));
  table.appendChild(headerRow);

  entries
    .sort((a, b) => (b[1].lastUsed ?? 0) - (a[1].lastUsed ?? 0))
    .forEach(([hostname, record]) => {
      const row = document.createElement('tr');
      const when = record.lastUsed ? new Date(record.lastUsed).toLocaleString() : 'unknown';
      row.appendChild(cell('td', hostname));
      row.appendChild(cell('td', record.shape));
      row.appendChild(cell('td', when));
      table.appendChild(row);
    });

  container.replaceChildren(table);
}

document.getElementById('remap').addEventListener('click', async () => {
  if (browser.commands && typeof browser.commands.openShortcutSettings === 'function') {
    try {
      await browser.commands.openShortcutSettings();
      return;
    } catch (err) {
      console.warn('TabRelay: openShortcutSettings failed', err);
    }
  }
  document.getElementById('remap-fallback').hidden = false;
});

document.getElementById('clear').addEventListener('click', async () => {
  await browser.storage.local.set({ origins: {} });
  document.getElementById('status').textContent = 'Remembered origins cleared.';
  await renderOrigins();
});

renderOrigins().catch((err) => console.error('TabRelay: failed to render origins', err));

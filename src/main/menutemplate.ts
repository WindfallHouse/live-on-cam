import type { MenuItemConstructorOptions } from 'electron';

/** The app menu while the list is locked or not open: only About, Hide and Quit, with the name people see. */
export function simpleMenuTemplate(name: string, onUninstall?: () => void): MenuItemConstructorOptions[] {
  return [
    {
      label: name,
      submenu: [
        { role: 'about', label: `About ${name}` },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${name}` }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        ...(onUninstall ? [{ label: `Uninstall ${name}…`, click: onUninstall }, { type: 'separator' as const }] : []),
        { role: 'quit', label: `Quit ${name}` },
      ],
    },
    { role: 'editMenu' },
  ];
}

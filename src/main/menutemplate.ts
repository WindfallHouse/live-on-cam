import type { MenuItemConstructorOptions } from 'electron';

/** The app menu while the list is locked or not open: only About, Hide and Quit, with the name people see. */
export function simpleMenuTemplate(name: string): MenuItemConstructorOptions[] {
  return [
    {
      label: name,
      submenu: [
        { role: 'about', label: `About ${name}` },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${name}` }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: `Quit ${name}` },
      ],
    },
    { role: 'editMenu' },
  ];
}

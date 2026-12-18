/**
 * The words on an account row's Nickname and Hide/Show buttons (Accounts), with their screen-reader
 * names and tooltips. Each visible word is part of its accessible name, so voice control ("tap Hide")
 * finds the button by what it shows.
 */
export function accountActionLabels(name: string, hidden: boolean) {
  return {
    nickname: { text: 'Nickname', aria: `Set a nickname for ${name}`, title: 'Give this account a nickname' },
    visibility: hidden
      ? { text: 'Show', aria: `Show ${name}`, title: 'Count this account again' }
      : { text: 'Hide', aria: `Hide ${name}`, title: 'Hide this account and leave it out of totals' },
  };
}

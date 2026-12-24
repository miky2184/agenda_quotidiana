import { Extension, InputRule } from '@tiptap/core';

export function currentTime(): string {
  return new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' }).format(new Date());
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    timeStamp: {
      /** Inserisce "HH:MM — " in grassetto alla posizione del cursore. */
      insertTime: () => ReturnType;
    };
  }
}

/** `/ora` + spazio → orario corrente in grassetto, come in un diario a mano. */
export const TimeStamp = Extension.create({
  name: 'timeStamp',

  addCommands() {
    return {
      insertTime:
        () =>
        ({ chain }) =>
          chain()
            .focus()
            .insertContent([
              { type: 'text', text: `${currentTime()} —`, marks: [{ type: 'bold' }] },
              { type: 'text', text: ' ' },
            ])
            .unsetBold()
            .run(),
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|\s)(\/ora)\s$/i,
        handler: ({ state, range, match }) => {
          const full = match[0];
          const start = range.from + full.indexOf('/');
          const bold = state.schema.marks.bold;
          const label = state.schema.text(`${currentTime()} —`, bold ? [bold.create()] : []);
          state.tr.replaceWith(start, range.to, [label, state.schema.text(' ')]);
          if (bold) state.tr.removeStoredMark(bold);
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return { 'Mod-Shift-o': () => this.editor.commands.insertTime() };
  },
});

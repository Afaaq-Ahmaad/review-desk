'use client';

import { useEffect, useRef } from 'react';
import buttons from '@/ui/Button.module.css';
import { Key } from '@/ui/Key';
import { SHEET } from './shortcuts';
import styles from './ShortcutSheet.module.css';

interface ShortcutSheetProps {
  onClose(): void;
  hasSecondOpinion: boolean;
  singleKeys: boolean;
  setSingleKeys(on: boolean): void;
}

export function ShortcutSheet(props: ShortcutSheetProps) {
  const { onClose, hasSecondOpinion, singleKeys, setSingleKeys } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      aria-labelledby="shortcuts-title"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      onKeyDown={(event) => {
        if (event.key === '?') dialog.current?.close();
      }}
    >
      <div className={styles.inside}>
        <header>
          <h2 id="shortcuts-title">Keyboard</h2>
          <button type="button" className={buttons.button} onClick={() => dialog.current?.close()}>
            Close <Key>Esc</Key>
          </button>
        </header>
        <div className={styles.groups}>
          {SHEET.map(({ title, shortcuts }) => (
            <section key={title}>
              <h3>{title}</h3>
              <dl>
                {shortcuts.filter((one) => hasSecondOpinion || !one.needsModel).map(({ keys, does }) => (
                  <div key={does}>
                    <dt>
                      {keys.map((key) => (
                        <Key key={key}>{key}</Key>
                      ))}
                    </dt>
                    <dd>{does}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <label className={styles.option}>
          <input
            type="checkbox"
            checked={singleKeys}
            onChange={(event) => setSingleKeys(event.target.checked)}
          />
          Use single letters and digits as shortcuts. Turn this off if you work with speech input;
          the arrows, Enter, Delete, F2, Ctrl Z and Ctrl Enter keep working.
        </label>
      </div>
    </dialog>
  );
}

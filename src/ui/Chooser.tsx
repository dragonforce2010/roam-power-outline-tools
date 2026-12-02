import { Button, Classes, Dialog, InputGroup } from "@blueprintjs/core";
import React from "react";

export interface Choice {
  id: string;
  label: string;
}

type Request = { title: string; body?: string; choices: Choice[]; input?: string; resolve: (value: { id: string; text: string } | null) => void };

export class ChooserController {
  request: Request | null = null;
  onChange: (() => void) | null = null;

  choose(title: string, choices: Choice[], options: { body?: string; input?: string } = {}): Promise<{ id: string; text: string } | null> {
    this.request?.resolve(null);
    return new Promise((resolve) => {
      this.request = {
        title,
        choices,
        ...options,
        resolve: (value) => {
          this.request = null;
          this.onChange?.();
          resolve(value);
        },
      };
      this.onChange?.();
    });
  }
}

/** A keyboard-friendly list of choices: 1–9 pick, Esc cancels; optional text input. */
export function Chooser({ controller, cancel }: { controller: ChooserController; cancel: () => string }) {
  const [, setVersion] = React.useState(0);
  const [text, setText] = React.useState("");
  React.useEffect(() => {
    controller.onChange = () => {
      setVersion((v) => v + 1);
      setText("");
    };
    return () => {
      controller.onChange = null;
    };
  }, [controller]);
  const request = controller.request;
  if (!request) return null;
  return (
    <Dialog isOpen onClose={() => request.resolve(null)} title={request.title} icon="properties" className="olt-dialog">
      <div
        className={Classes.DIALOG_BODY}
        onKeyDown={(event) => {
          const n = Number(event.key);
          if (!request.input && n >= 1 && n <= request.choices.length) {
            event.preventDefault();
            request.resolve({ id: request.choices[n - 1].id, text });
          }
        }}
        tabIndex={-1}
        ref={(el) => {
          if (el && !request.input) el.focus();
        }}
      >
        {request.body && <p>{request.body}</p>}
        {request.input !== undefined && (
          <InputGroup
            autoFocus
            value={text}
            placeholder={request.input}
            aria-label={request.input}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && text) request.resolve({ id: request.choices[0]?.id ?? "ok", text });
            }}
          />
        )}
        <div className="olt-choices">
          {request.choices.map((choice, index) => (
            <Button key={choice.id} fill onClick={() => request.resolve({ id: choice.id, text })} disabled={request.input !== undefined && !text}>
              {!request.input && <kbd className="olt-kbd">{index + 1}</kbd>} {choice.label}
            </Button>
          ))}
        </div>
      </div>
      <div className={Classes.DIALOG_FOOTER}>
        <div className={Classes.DIALOG_FOOTER_ACTIONS}>
          <Button text={cancel()} onClick={() => request.resolve(null)} />
        </div>
      </div>
    </Dialog>
  );
}

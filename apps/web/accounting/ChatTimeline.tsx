import {
  createElement,
  lazy,
  memo,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { RootContent } from "hast";
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  Copy,
  Paperclip,
  Pencil,
  Reply,
  RotateCcw,
} from "lucide-react";
import { ChatAttachment } from "./ChatAttachment";
import { ChatActivity, type Running } from "./ChatActivity";
import type { Turn } from "./conversations";
import { today, type Route } from "./books";
import { useCopy } from "./Common";

// Only render formatting. Model-supplied attributes, media, links and interactive
// elements must never open files, fetch remote resources or trigger book actions.
const formatting = new Set([
  "p",
  "strong",
  "em",
  "del",
  "br",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "b",
  "i",
  "sup",
  "sub",
]);
function renderNode(node: RootContent, key: number): ReactNode {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return null;
  const children = node.children.map(renderNode);
  if (node.tagName === "table")
    return (
      <div key={key} className="chat-markdown-table-container">
        <table>{children}</table>
      </div>
    );
  if (node.tagName === "img") return String(node.properties.alt ?? "");
  if (!formatting.has(node.tagName)) return children;
  if (node.tagName === "ol")
    return (
      <ol key={key} start={Number(node.properties.start) || 1}>
        {children}
      </ol>
    );
  return createElement(node.tagName, { key }, children.length ? children : undefined);
}
function PlainMessage({ text }: { text: string }) {
  return <div className="whitespace-pre-wrap">{text}</div>;
}
// The composer and local reports don't need Markdown. A missing formatter
// after an upgrade must still leave the saved response readable.
const RichMessage = lazy(async () => {
  try {
    const { parseChatMarkdown } = await import("@t3tools/shared/markdownPipeline");
    return {
      default: function FormattedMessage({ text }: { text: string }) {
        try {
          return <>{parseChatMarkdown(text).children.map(renderNode)}</>;
        } catch {
          return <PlainMessage text={text} />;
        }
      },
    };
  } catch {
    return { default: PlainMessage };
  }
});
const Message = memo(function Message({ text }: { text: string }) {
  return (
    <div className="chat-markdown" dir="auto">
      <Suspense fallback={<PlainMessage text={text} />}>
        <RichMessage text={text} />
      </Suspense>
    </div>
  );
});

function CopyMessage({ text }: { text: string }) {
  const { copy, done, dialog } = useCopy(text, "Copy message");
  return (
    <>
      <button aria-label={done ? "Copied" : "Copy message"} onClick={copy}>
        {done ? <Check size={14} /> : <Copy size={14} />}
      </button>
      {dialog}
    </>
  );
}

export type ChatPreview = { file: File; reviewedText: boolean };

export function ChatTimeline({
  previews,
  reuse,
  pendingFile,
  inline,
  children,
  turns,
  waiting,
  activity,
  visible,
  revision,
  follow,
  refresh,
  edit,
  reply,
}: {
  previews: ReadonlyMap<string, ChatPreview>;
  reuse: ((preview: ChatPreview) => void) | undefined;
  pendingFile: File | undefined;
  inline: boolean;
  children?: ReactNode;
  turns: Turn[];
  waiting: string;
  activity: Running | undefined;
  visible: boolean;
  revision: number;
  follow: (route: Route) => void;
  refresh: ((question: string) => void) | undefined;
  edit: (turn: Turn) => void;
  reply: (answer: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const day = today();
  const anchor = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const [away, setAway] = useState(false);
  const jump = () => {
    const el = panel.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  useLayoutEffect(() => {
    if (!visible) return;
    const el = panel.current;
    if (inline) {
      anchor.current?.scrollIntoView({ block: "start" });
      return;
    }
    if (el && (waiting || (turns.length && followLatest.current))) el.scrollTop = el.scrollHeight;
  }, [visible, turns.length, waiting, inline]);
  return (
    <>
      <div
        className="aa-scroll"
        ref={panel}
        role="log"
        aria-label="Conversation"
        onScroll={(e) => {
          const el = e.currentTarget;
          followLatest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          setAway(!followLatest.current);
        }}
      >
        <div className="aa-log">
          {turns.map((t) => {
            const preview = previews.get(t.id);
            const report =
              t.provider === "offline" &&
              !t.attachment &&
              !t.incompleteLinks &&
              typeof t.answer.reportDate === "string";
            const stale = t.revision !== revision || (report && t.answer.reportDate !== day);
            return (
              <article key={t.id}>
                <div className="rt-prompt">
                  <div data-user-message-bubble="" className="aa-question" dir="auto">
                    {preview ? (
                      <div>
                        <ChatAttachment file={preview.file} />
                      </div>
                    ) : (
                      t.attachment && (
                        <small>
                          <Paperclip size={13} />
                          {t.attachment}
                        </small>
                      )
                    )}
                    {t.question}
                  </div>
                  <div className="aa-response-tools">
                    <button
                      aria-label="Edit and resend"
                      disabled={!!waiting}
                      onClick={() => edit(t)}
                    >
                      <Pencil size={14} />
                    </button>
                    <CopyMessage text={t.question} />
                  </div>
                </div>
                {t.activity && typeof t.activity === "object" && <ChatActivity work={t.activity} />}
                <div className="rt-answer">
                  {t.activity?.outcome === "stopped" ? (
                    <p className="text-muted-foreground">{t.answer.text}</p>
                  ) : t.error ? (
                    <p role="alert" className="text-destructive">
                      {t.answer.text}
                    </p>
                  ) : report && t.answer.text.startsWith("Daily briefing · ") ? (
                    <div className="space-y-3">
                      {t.answer.text.split("\n\n").map((section) => {
                        const [heading, ...details] = section.split("\n");
                        return (
                          <div key={heading}>
                            <strong className="font-medium">{heading}</strong>
                            {!!details.length && (
                              <p className="mt-1 text-[13px] whitespace-pre-wrap text-muted-foreground">
                                {details.join("\n")}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : t.invoiceMode || t.answer.links.length ? (
                    <p className="whitespace-pre-wrap">{t.answer.text}</p>
                  ) : (
                    <Message text={t.answer.text} />
                  )}
                  {!t.error &&
                    (stale ? (
                      <div>
                        <small>
                          {t.revision !== revision
                            ? "Books changed since this answer."
                            : "This report is from an earlier day."}
                        </small>
                        {report && refresh && (
                          <button
                            className="aa-action"
                            onClick={() => {
                              followLatest.current = true;
                              refresh(t.question);
                            }}
                          >
                            <RotateCcw size={14} /> Refresh from books
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        {t.answer.reminder && <div className="aa-message">{t.answer.reminder}</div>}
                        <div className="flex flex-wrap gap-x-2">
                          {t.answer.links.map((l) => (
                            <button
                              className="aa-action"
                              key={JSON.stringify(l.route)}
                              aria-label={
                                l.route.page === "invoice" && l.route.id && report
                                  ? "Open " + l.label
                                  : undefined
                              }
                              onClick={() => follow(l.route)}
                            >
                              {l.label}
                              <ArrowUpRight size={14} />
                            </button>
                          ))}
                        </div>
                      </>
                    ))}
                  <div className="aa-response-tools">
                    {reuse && preview && (
                      <button
                        aria-label={"Ask about " + preview.file.name + " again"}
                        onClick={() => reuse(preview)}
                      >
                        <Paperclip size={14} /> Reuse file
                      </button>
                    )}
                    {t.error ? (
                      <button disabled={!!waiting} onClick={() => edit(t)}>
                        <RotateCcw size={14} /> Retry
                      </button>
                    ) : (
                      <>
                        <CopyMessage
                          text={stale ? t.answer.text : (t.answer.reminder ?? t.answer.text)}
                        />
                        <button
                          aria-label="Quote reply"
                          disabled={!!waiting}
                          onClick={() => reply(t.answer.text)}
                        >
                          <Reply size={15} />
                        </button>
                      </>
                    )}
                    {t.createdAt && (
                      <time>
                        {new Date(t.createdAt).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </time>
                    )}
                    <span>{t.via}</span>
                  </div>
                </div>
              </article>
            );
          })}
          {inline && (
            <div ref={anchor} className="aa-inline">
              {children}
            </div>
          )}
          {waiting && (
            <article>
              <div className="aa-question" data-user-message-bubble="" dir="auto">
                {pendingFile && (
                  <div>
                    <ChatAttachment file={pendingFile} />
                  </div>
                )}
                {waiting}
              </div>
              {activity && <ChatActivity work={activity} />}
            </article>
          )}
        </div>
      </div>
      {away && (
        <div className="rt-jump">
          <button aria-label="Scroll to bottom" onClick={jump}>
            <ArrowDown size={16} />
          </button>
        </div>
      )}
    </>
  );
}

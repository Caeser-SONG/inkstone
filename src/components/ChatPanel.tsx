import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, CaretDown, ChatCircleDots } from "@phosphor-icons/react";
import { askWritingAgent } from "../services/model";
import type { CreativeCharter, LibraryItem, ModelConfig, NovelProject, SavedChapter, StoryAnalysis, WritingSkill } from "../types/story";

export function ChatPanel({ expanded, onExpandedChange, config, project, chapters, analysis, library, skills, charter }: {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  config: ModelConfig;
  project?: NovelProject;
  chapters: SavedChapter[];
  analysis: StoryAnalysis | null;
  library: LibraryItem[];
  skills: WritingSkill[];
  charter?: CreativeCharter;
}) {
  const transcriptId = useId();
  const transcript = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<{ role: "user" | "assistant"; text: string }[]>([]);

  useLayoutEffect(() => {
    if (expanded && transcript.current) {
      transcript.current.scrollTop = transcript.current.scrollHeight;
    }
  }, [expanded, messages, busy]);

  const send = async () => {
    const question = message.trim();
    if (!question || busy) return;
    onExpandedChange(true);
    setMessages((all) => [...all, { role: "user", text: question }]);
    setMessage("");
    if (!config.apiKey.trim()) {
      setMessages((all) => [...all, { role: "assistant", text: "请先在模型设置中配置 API Key 并选择模型。" }]);
      return;
    }
    setBusy(true);
    try {
      const answer = await askWritingAgent(config, question, { project, chapters, analysis, library, skills, charter });
      setMessages((all) => [...all, { role: "assistant", text: answer }]);
    } catch (error) {
      setMessages((all) => [...all, {
        role: "assistant",
        text: `回答失败：${error instanceof Error ? error.message : "未知错误"}`,
      }]);
    } finally {
      setBusy(false);
    }
  };

  const usePrompt = (prompt: string) => {
    setMessage(prompt);
    input.current?.focus();
  };

  return (
    <section className="chat-panel" aria-label="写作搭档">
      <button type="button" className="chat-toggle" aria-expanded={expanded} aria-controls={transcriptId}
        onClick={() => onExpandedChange(!expanded)}>
        <ChatCircleDots size={16} weight="fill" aria-hidden="true" />
        <span>写作搭档</span>
        <CaretDown size={14} aria-hidden="true" />
      </button>
      <div className="chat-transcript" id={transcriptId} hidden={!expanded}>
        <div className="chat-messages" ref={transcript} role="log" aria-label="对话记录" tabIndex={0}>
          {messages.length === 0 && <p className="chat-empty">可以问下一幕怎么写，或请搭档检查人物动机。</p>}
          {messages.map((item, index) => <div className={`message ${item.role}`} key={index}>{item.text}</div>)}
          {busy && <div className="message">正在思考…</div>}
        </div>
        {messages.length === 0 && <div className="quick-prompts">
          <button type="button" onClick={() => usePrompt("给我三个下一幕冲突方案")}>推演冲突</button>
          <button type="button" onClick={() => usePrompt("检查人物动机")}>检查动机</button>
        </div>}
      </div>
      <div className="chat-input">
        <textarea
          ref={input}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            void send();
          }}
          placeholder="问问故事、角色或正文…"
          aria-label="与写作搭档对话"
        />
        <button type="button" onClick={() => void send()} disabled={busy || !message.trim()} aria-label="发送消息">
          <ArrowUp size={17} weight="bold" />
        </button>
      </div>
    </section>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, Copy, Loader2, Plus } from 'lucide-react';
import { agentApi } from '../api.js';

const QUICK_PROMPTS = [
  'Summarize all 5 objects',
  'Show recent Accounts',
  'Open Opportunities summary',
  'Recent Leads & Cases',
];

function SalesforceSparkIcon() {
  return (
    <svg viewBox="0 0 48 34" className="claude-sf-icon" aria-hidden="true">
      <path
        fill="#00A1E0"
        d="M19.8 4.4c1.9-2 4.6-3.2 7.6-3.2 4.7 0 8.7 3 10.1 7.2 1.3-.5 2.7-.8 4.2-.8 5.4 0 9.8 4.4 9.8 9.8s-4.4 9.8-9.8 9.8H11.2C5.6 27.2 1 22.6 1 17c0-4.9 3.5-9 8.2-10 .8-3.8 4.2-6.6 8.2-6.6 1 0 1.7.2 2.4.4v3.6z"
        transform="translate(-1 -1) scale(0.92)"
      />
    </svg>
  );
}

export default function HomeView({ userName }) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(null);
  const [sessionMode, setSessionMode] = useState(null);
  const [sequenceId, setSequenceId] = useState(1);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState(null);

  const chatEndRef = useRef(null);
  const textareaRef = useRef(null);

  const firstName = userName ? String(userName).trim().split(/\s+/)[0] : '';
  const hasConversation = messages.length > 0 || sending || Boolean(error);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, error]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [input]);

  const sendPrompt = async (promptText) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    setError('');
    setInput('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: trimmed }]);
    setSending(true);

    try {
      let activeSessionId = sessionId;
      let activeMode = sessionMode;
      let nextSeq = sequenceId;

      if (!activeSessionId) {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
        const sessionRes = await agentApi.startSession(tz);
        activeSessionId = sessionRes.sessionId;
        activeMode = sessionRes.mode || null;
        setSessionId(activeSessionId);
        setSessionMode(activeMode);
        nextSeq = 1;
      }

      let msgRes;
      try {
        msgRes = await agentApi.sendMessage(activeSessionId, nextSeq, trimmed, activeMode);
      } catch (err) {
        if (err.status === 404 || err.status === 410) {
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
          const fresh = await agentApi.startSession(tz);
          activeSessionId = fresh.sessionId;
          activeMode = fresh.mode || null;
          setSessionId(activeSessionId);
          setSessionMode(activeMode);
          nextSeq = 1;
          msgRes = await agentApi.sendMessage(activeSessionId, 1, trimmed, activeMode);
        } else {
          throw err;
        }
      }

      if (msgRes.nextSessionId) {
        setSessionId(msgRes.nextSessionId);
      }
      if (msgRes.mode) {
        setSessionMode(msgRes.mode);
      }

      setSequenceId(nextSeq + 1);
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'agent', text: msgRes.reply },
      ]);
    } catch (err) {
      setError(err.message || 'Unable to reach Salesforce Assistant right now.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendPrompt(input);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendPrompt(input);
    }
  };

  const handleResetChat = () => {
    if (sessionId) {
      agentApi.endSession(sessionId).catch(() => {});
    }
    setSessionId(null);
    setSessionMode(null);
    setSequenceId(1);
    setMessages([]);
    setError('');
  };

  const handleCopy = async (id, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard permission issues
    }
  };

  const composerBox = (
    <form className="claude-composer" onSubmit={handleSubmit}>
      <textarea
        ref={textareaRef}
        rows={1}
        className="claude-textarea"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="How can I help you today?"
        disabled={sending}
        aria-label="Message Salesforce Assistant"
      />
      <div className="claude-composer-bar">
        <span className="claude-model-tag">
          <SalesforceSparkIcon />
          <span>Salesforce CRM · 5 Objects</span>
        </span>

        <button
          type="submit"
          className="claude-send-btn"
          disabled={!input.trim() || sending}
          aria-label="Send message"
        >
          {sending ? <Loader2 size={16} className="spin" /> : <ArrowUp size={17} />}
        </button>
      </div>
    </form>
  );

  return (
    <div className={`claude-shell ${hasConversation ? 'is-active' : 'is-empty'}`}>
      {hasConversation ? (
        <>
          <div className="claude-topbar">
            <button
              type="button"
              className="claude-new-btn"
              onClick={handleResetChat}
              disabled={sending}
            >
              <Plus size={14} />
              <span>New chat</span>
            </button>
          </div>

          <div className="claude-thread" aria-live="polite">
            {messages.map((msg) =>
              msg.role === 'user' ? (
                <div key={msg.id} className="claude-msg-user-row">
                  <div className="claude-msg-user">{msg.text}</div>
                </div>
              ) : (
                <div key={msg.id} className="claude-msg-agent-row">
                  <div className="claude-agent-badge" aria-hidden="true">
                    <SalesforceSparkIcon />
                  </div>
                  <div className="claude-msg-agent-body">
                    <div className="claude-msg-agent-text">{msg.text}</div>
                    <button
                      type="button"
                      className="claude-copy-btn"
                      onClick={() => handleCopy(msg.id, msg.text)}
                      title="Copy response"
                    >
                      {copiedId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              )
            )}

            {sending && (
              <div className="claude-msg-agent-row">
                <div className="claude-agent-badge" aria-hidden="true">
                  <SalesforceSparkIcon />
                </div>
                <div className="claude-typing">
                  <Loader2 size={15} className="spin" />
                  <span>Thinking...</span>
                </div>
              </div>
            )}

            {error && <div className="alert alert-error">{error}</div>}

            <div ref={chatEndRef} />
          </div>

          <div className="claude-dock">{composerBox}</div>
        </>
      ) : (
        <div className="claude-empty-center">
          <div className="claude-welcome-header">
            <div className="claude-welcome-emblem">
              <SalesforceSparkIcon />
            </div>
            <h2>
              How can I help you{firstName ? `, ${firstName}` : ''}?
            </h2>
          </div>

          {composerBox}

          <div className="claude-chips">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="claude-chip"
                onClick={() => sendPrompt(prompt)}
                disabled={sending}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

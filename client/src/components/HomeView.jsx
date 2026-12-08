import React, { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, RotateCcw, Send, User } from 'lucide-react';
import { agentApi } from '../api.js';

const QUICK_PROMPTS = [
  'Give me a summary of all 5 objects',
  'Summarize recent Accounts',
  'Show open Opportunities summary',
  'Summarize recent Leads and Cases',
];

export default function HomeView({ userName }) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(null);
  const [sequenceId, setSequenceId] = useState(1);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const chatEndRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendPrompt = async (promptText) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    setError('');
    setInput('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: trimmed }]);
    setSending(true);

    try {
      let activeSessionId = sessionId;
      let nextSeq = sequenceId;

      if (!activeSessionId) {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
        const sessionRes = await agentApi.startSession(tz);
        activeSessionId = sessionRes.sessionId;
        setSessionId(activeSessionId);
        nextSeq = 1;
      }

      let msgRes;
      try {
        msgRes = await agentApi.sendMessage(activeSessionId, nextSeq, trimmed);
      } catch (err) {
        // Retry once with a fresh session if the previous session expired
        if (err.status === 404 || err.status === 410) {
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
          const fresh = await agentApi.startSession(tz);
          activeSessionId = fresh.sessionId;
          setSessionId(activeSessionId);
          nextSeq = 1;
          msgRes = await agentApi.sendMessage(activeSessionId, 1, trimmed);
        } else {
          throw err;
        }
      }

      setSequenceId(nextSeq + 1);
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'agent', text: msgRes.reply },
      ]);
    } catch (err) {
      setError(err.message || 'Unable to reach Agentforce right now.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendPrompt(input);
  };

  const handleResetChat = () => {
    if (sessionId) {
      agentApi.endSession(sessionId).catch(() => {});
    }
    setSessionId(null);
    setSequenceId(1);
    setMessages([]);
    setError('');
  };

  return (
    <div className="home-view">
      <div className="home-greeting-bar">
        <span className="home-greeting">Welcome, {userName || 'User'}</span>
        {messages.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleResetChat}
            disabled={sending}
          >
            <RotateCcw size={14} />
            <span>New Chat</span>
          </button>
        )}
      </div>

      <section className="agent-hero-card">
        <div className="agent-hero-header">
          <span className="agent-hero-icon" aria-hidden="true">
            <Bot size={22} />
          </span>
          <h2>How can I help you?</h2>
        </div>
        <p className="agent-hero-subtitle">
          Ask about your accounts, opportunities, leads, contacts, or cases
        </p>

        <form className="agent-pill-form" onSubmit={handleSubmit}>
          <input
            type="text"
            className="agent-pill-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="How can I help you?"
            disabled={sending}
            aria-label="Ask Agentforce"
          />
          <button
            type="submit"
            className="agent-send-btn"
            disabled={!input.trim() || sending}
            aria-label="Send message"
          >
            {sending ? <Loader2 size={18} className="spin" /> : <Send size={17} />}
          </button>
        </form>
      </section>

      <div className="agent-quick-prompts">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            className="agent-prompt-chip"
            onClick={() => sendPrompt(q)}
            disabled={sending}
          >
            {q}
          </button>
        ))}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {(messages.length > 0 || sending) && (
        <section className="agent-chat-thread" aria-live="polite">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`chat-row ${msg.role === 'user' ? 'is-user' : 'is-agent'}`}
            >
              <div className={`chat-avatar ${msg.role === 'user' ? 'is-user' : 'is-agent'}`}>
                {msg.role === 'user' ? <User size={15} /> : <Bot size={15} />}
              </div>
              <div className={`chat-bubble ${msg.role === 'user' ? 'is-user' : 'is-agent'}`}>
                {msg.text}
              </div>
            </div>
          ))}

          {sending && (
            <div className="chat-row is-agent">
              <div className="chat-avatar is-agent">
                <Bot size={15} />
              </div>
              <div className="chat-bubble is-agent is-typing">
                <Loader2 size={15} className="spin" />
                <span>Agentforce is thinking...</span>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </section>
      )}
    </div>
  );
}

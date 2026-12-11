import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Send, Plus, MessageCircle, HelpCircle, Video, Radio, Lock, Trash2, CircleCheck, Clock, ArrowLeft, Search, ExternalLink, Users, Pencil } from 'lucide-react';
import { api, fmtDateTime, fmtTime, timeAgo, DAYS } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LookupSelect, FormFields, validate } from '../lib/Form';
import { Avatar, Badge, Empty, Loading, Modal, PageHeader, Pills, toast, useFetch, confirmDialog, useDebounce } from '../lib/ui';

const STAFF = ['admin', 'teacher', 'accountant', 'librarian'];

/* ---------- Messages ---------- */
export function Messages() {
  const { user, refresh } = useAuth();
  const [convs, setConvs] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [active, setActive] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [picking, setPicking] = useState(false);
  const box = useRef();
  const loadConvs = () => api.get('/comm/conversations').then(setConvs);
  useEffect(() => { loadConvs(); api.get('/comm/contacts').then(setContacts); }, []);
  useEffect(() => {
    if (!active) return;
    const load = () => api.get('/comm/messages/' + active.id).then((m) => { setMsgs(m); refresh(); });
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [active]); // eslint-disable-line
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [msgs]);
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    try { await api.post('/comm/messages', { to_user: active.id, body: text }); setText(''); setMsgs(await api.get('/comm/messages/' + active.id)); loadConvs(); } catch (er) { toast.error(er); }
  };
  return (
    <>
      <PageHeader title="Messages" subtitle={['student', 'parent'].includes(user.role) ? 'Two-way communication with teachers and the school office.' : 'Chat with staff, students and parents.'}>
        <button className="btn btn-primary" onClick={() => setPicking(true)}><Plus size={16} /> New Message</button>
      </PageHeader>
      <div className="card chat">
        <div className="chat-list">
          {!convs.length && <Empty text="No conversations yet" />}
          {convs.map((c) => (
            <div key={c.other_id} className={`chat-item ${active?.id === c.other_id ? 'active' : ''}`} onClick={() => setActive({ id: c.other_id, name: c.name, role: c.role })}>
              <Avatar name={c.name} size="sm" />
              <div style={{ minWidth: 0, flex: 1 }}><div className="row between"><b className="small">{c.name}</b><span className="tiny faint">{timeAgo(c.last_at)}</span></div>
                <div className="tiny muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.last_body}</div></div>
              {c.unread > 0 && <Badge color="purple" plain>{c.unread}</Badge>}
            </div>
          ))}
        </div>
        <div className="chat-main">
          {!active ? <div className="loading-box"><Empty text="Select a conversation or start a new one" icon={MessageCircle} /></div> : <>
            <div className="card-head"><div className="row"><Avatar name={active.name} size="sm" /><div><b>{active.name}</b><div className="tiny faint" style={{ textTransform: 'capitalize' }}>{active.role}</div></div></div></div>
            <div className="chat-msgs" ref={box}>
              {msgs.map((m) => <div key={m.id} className={`bubble ${m.from_user === user.id ? 'me' : 'them'}`}>{m.body}<div className="meta">{fmtDateTime(m.created_at)}</div></div>)}
              {!msgs.length && <Empty text="Say hello 👋" />}
            </div>
            <form className="chat-input" onSubmit={send}><input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" /><button className="btn btn-primary"><Send size={16} /></button></form>
          </>}
        </div>
      </div>
      <Modal open={picking} onClose={() => setPicking(false)} title="New message" size="sm">
        <div style={{ maxHeight: 400, overflowY: 'auto' }}>{contacts.map((c) => <div key={c.id} className="chat-item" onClick={() => { setActive(c); setPicking(false); }}><Avatar name={c.name} size="sm" /><div><b className="small">{c.name}</b><div className="tiny faint" style={{ textTransform: 'capitalize' }}>{c.role}</div></div></div>)}</div>
      </Modal>
    </>
  );
}

/* ---------- Q&A ---------- */
export function QA() {
  const { user, me } = useAuth();
  const isStaff = STAFF.includes(user.role);
  const [filter, setFilter] = useState(isStaff ? 'open' : '');
  const { data, loading, reload } = useFetch('/comm/qa', { status: filter });
  const [ask, setAsk] = useState(null);
  const [ans, setAns] = useState({});
  const courseId = me.student?.course_id || me.children?.[0]?.course_id;
  const submitQ = async () => { try { await api.post('/comm/qa', ask); toast.success('Question posted'); setAsk(null); reload(); } catch (e) { toast.error(e); } };
  const answer = async (q) => { try { await api.put(`/comm/qa/${q.id}/answer`, { answer: ans[q.id] }); toast.success('Answer posted'); reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Ask a Question" subtitle="Students ask their doubts from the dashboard; teachers answer them.">
        {isStaff && <Pills value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Unanswered' }, { value: '', label: 'All' }]} />}
        {user.role === 'student' && <button className="btn btn-primary" onClick={() => setAsk({})}><HelpCircle size={16} /> Ask Question</button>}
      </PageHeader>
      {loading ? <Loading /> : !data?.length ? <div className="card"><Empty text="No questions" /></div> : (
        <div className="grid">
          {data.map((q) => (
            <div key={q.id} className="card card-pad">
              <div className="row between wrap"><div className="row"><Avatar name={q.asked_by} size="sm" /><div><b>{q.asked_by}</b><div className="tiny faint">{q.subject_name} {q.course_name && `· ${q.course_name}`} · {timeAgo(q.created_at)}</div></div></div><Badge>{q.answer ? 'Solved' : 'Open'}</Badge></div>
              <h3 style={{ margin: '12px 0 8px', fontWeight: 600 }}>{q.question}</h3>
              {q.answer ? <div className="notice ok"><CircleCheck size={18} color="var(--success)" style={{ flexShrink: 0 }} /><div><div>{q.answer}</div><div className="tiny faint">— {q.answered_by_name}, {timeAgo(q.answered_at)}</div></div></div>
                : isStaff && <div className="row"><input className="input" placeholder="Write an answer…" value={ans[q.id] || ''} onChange={(e) => setAns({ ...ans, [q.id]: e.target.value })} /><button className="btn btn-primary" disabled={!ans[q.id]} onClick={() => answer(q)}>Answer</button></div>}
            </div>
          ))}
        </div>
      )}
      <Modal open={!!ask} onClose={() => setAsk(null)} title="Ask a question" footer={<><button className="btn" onClick={() => setAsk(null)}>Cancel</button><button className="btn btn-primary" disabled={!ask?.question} onClick={submitQ}>Post</button></>}>
        {ask && <div className="grid" style={{ gap: 12 }}><div className="field"><label>Subject</label><LookupSelect lookup="subjects" params={{ course_id: courseId }} value={ask.subject_id} onChange={(v) => setAsk({ ...ask, subject_id: v })} /></div>
          <div className="field"><label>Your question</label><textarea className="input" rows={4} value={ask.question || ''} onChange={(e) => setAsk({ ...ask, question: e.target.value })} /></div></div>}
      </Modal>
    </>
  );
}

/* ---------- Online Tests ---------- */
export function Tests() {
  const { user, can } = useAuth();
  const isStaff = STAFF.includes(user.role);
  const { data, loading, reload } = useFetch('/comm/quizzes');
  const [take, setTake] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [result, setResult] = useState(null);
  const [builder, setBuilder] = useState(null);
  const [view, setView] = useState(null);
  const start = async (q) => { const d = await api.get('/comm/quizzes/' + q.id); setTake(d); setAnswers([]); setResult(null); };
  const submit = async () => { try { setResult(await api.post(`/comm/quizzes/${take.id}/attempt`, { answers })); reload(); } catch (e) { toast.error(e); } };
  const saveQuiz = async () => {
    const b = builder;
    if (!b.title || !b.course_id || !b.questions.length) return toast.error('Title, class and at least one question are required');
    if (b.questions.some((q) => !q.question || q.options.some((o) => !o))) return toast.error('Fill all questions and options');
    try { if (b.id) await api.put('/comm/quizzes/' + b.id, b); else await api.post('/comm/quizzes', b); toast.success('Test saved'); setBuilder(null); reload(); } catch (e) { toast.error(e); }
  };
  const del = async (q) => { if (await confirmDialog('Delete this test?')) { await api.del('/comm/quizzes/' + q.id); reload(); } };
  const edit = async (q) => { const d = await api.get('/comm/quizzes/' + q.id); setBuilder({ ...d, questions: d.questions.map((x) => ({ question: x.question, options: x.options, correct_index: x.correct_index, marks: x.marks })) }); };
  return (
    <>
      <PageHeader title="Online Tests" subtitle="Practice tests to develop students' skills, auto-graded instantly.">
        {isStaff && can('communication', true) && <button className="btn btn-primary" onClick={() => setBuilder({ duration_min: 10, published: true, questions: [{ question: '', options: ['', '', '', ''], correct_index: 0, marks: 1 }] })}><Plus size={16} /> Create Test</button>}
      </PageHeader>
      {loading ? <Loading /> : !data?.length ? <div className="card"><Empty text="No tests available" /></div> : (
        <div className="grid g3">
          {data.map((q) => (
            <div key={q.id} className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="row between"><Badge color="purple" plain>{q.subject_name || 'General'}</Badge><span className="small faint"><Clock size={13} /> {q.duration_min} min</span></div>
              <h3>{q.title}</h3><p className="small muted" style={{ margin: 0, flex: 1 }}>{q.description}</p>
              <div className="small faint">{q.questions} questions · {q.course_name}{isStaff && ` · ${q.attempts} attempts`}</div>
              {isStaff ? <div className="row"><button className="btn btn-sm" onClick={async () => setView(await api.get('/comm/quizzes/' + q.id))}>Results</button>{can('communication', true) && <><button className="btn btn-sm btn-ghost" onClick={() => edit(q)}><Pencil size={14} /></button><button className="btn btn-sm btn-ghost" onClick={() => del(q)}><Trash2 size={14} /></button></>}</div>
                : q.my_attempt ? <div className="row between"><Badge color="green">Score {q.my_attempt.score}/{q.my_attempt.total}</Badge>{user.role === 'student' && <button className="btn btn-sm" onClick={() => start(q)}>Retake</button>}</div>
                  : user.role === 'student' ? <button className="btn btn-primary" onClick={() => start(q)}>Start Test</button> : <Badge color="gray">Not attempted</Badge>}
            </div>
          ))}
        </div>
      )}
      <Modal open={!!take} onClose={() => setTake(null)} title={take?.title} size="lg" footer={!result && <button className="btn btn-primary" onClick={submit}>Submit Test</button>}>
        {take && !result && take.questions.map((q, i) => (
          <div key={q.id} className="mb"><div className="bold mb" style={{ marginBottom: 8 }}>{i + 1}. {q.question}</div>
            {q.options.map((o, j) => <div key={j} className={`option ${answers[i] === j ? 'sel' : ''}`} onClick={() => { const a = [...answers]; a[i] = j; setAnswers(a); }}><input type="radio" readOnly checked={answers[i] === j} /> {o}</div>)}</div>
        ))}
        {result && <>
          <div className="center mb"><h1 style={{ fontSize: 44, color: 'var(--primary)' }}>{result.score}/{result.total}</h1><p className="muted">{Math.round((result.score / result.total) * 100)}% — {result.score / result.total >= 0.8 ? 'Excellent! 🎉' : result.score / result.total >= 0.5 ? 'Good effort 👍' : 'Keep practicing 💪'}</p></div>
          {result.review.map((r, i) => <div key={i} className="mb"><div className="bold" style={{ marginBottom: 6 }}>{i + 1}. {r.question}</div>{r.options.map((o, j) => <div key={j} className={`option ${j === r.correct ? 'correct' : j === +r.your ? 'wrong' : ''}`}>{o}</div>)}</div>)}
        </>}
      </Modal>
      <Modal open={!!view} onClose={() => setView(null)} title={view ? `${view.title} · Results` : ''} size="lg">
        {view && (view.attempts.length ? <table className="table"><thead><tr><th>Student</th><th>Score</th><th>Submitted</th></tr></thead><tbody>{view.attempts.map((a) => <tr key={a.id}><td><b>{a.student_name}</b><div className="tiny faint">{a.admission_no}</div></td><td><Badge color={a.score / a.total >= 0.5 ? 'green' : 'red'} plain>{a.score}/{a.total}</Badge></td><td>{fmtDateTime(a.submitted_at)}</td></tr>)}</tbody></table> : <Empty text="No attempts yet" />)}
      </Modal>
      <Modal open={!!builder} onClose={() => setBuilder(null)} title={builder?.id ? 'Edit Test' : 'Create Test'} size="lg" footer={<><button className="btn" onClick={() => setBuilder(null)}>Cancel</button><button className="btn btn-primary" onClick={saveQuiz}>Save Test</button></>}>
        {builder && <>
          <FormFields values={builder} setValues={setBuilder} fields={[{ name: 'title', label: 'Title', required: true }, { name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses', required: true }, { name: 'subject_id', label: 'Subject', type: 'lookup', lookup: 'subjects', lookupParams: (v) => ({ course_id: v.course_id }) }, { name: 'duration_min', label: 'Duration (min)', type: 'number' }, { name: 'published', label: 'Published', type: 'checkbox', checkLabel: 'Visible to students' }, { name: 'description', label: 'Description', type: 'textarea', rows: 2 }]} />
          <div className="divider" />
          {builder.questions.map((q, i) => (
            <div key={i} className="card card-pad mb" style={{ background: 'var(--surface-2)' }}>
              <div className="row between mb" style={{ marginBottom: 8 }}><b>Question {i + 1}</b><button className="btn btn-ghost btn-xs" onClick={() => setBuilder({ ...builder, questions: builder.questions.filter((_, j) => j !== i) })}><Trash2 size={14} /></button></div>
              <input className="input mb" style={{ marginBottom: 8 }} placeholder="Question text" value={q.question} onChange={(e) => { const qs = [...builder.questions]; qs[i] = { ...q, question: e.target.value }; setBuilder({ ...builder, questions: qs }); }} />
              {q.options.map((o, j) => (
                <div key={j} className="row" style={{ marginBottom: 6 }}><input type="radio" name={'c' + i} checked={q.correct_index === j} onChange={() => { const qs = [...builder.questions]; qs[i] = { ...q, correct_index: j }; setBuilder({ ...builder, questions: qs }); }} title="Correct answer" />
                  <input className="input input-sm" placeholder={`Option ${j + 1}`} value={o} onChange={(e) => { const qs = [...builder.questions]; const opts = [...q.options]; opts[j] = e.target.value; qs[i] = { ...q, options: opts }; setBuilder({ ...builder, questions: qs }); }} /></div>
              ))}
              <div className="tiny faint">Select the radio button next to the correct answer.</div>
            </div>
          ))}
          <button className="btn" onClick={() => setBuilder({ ...builder, questions: [...builder.questions, { question: '', options: ['', '', '', ''], correct_index: 0, marks: 1 }] })}><Plus size={15} /> Add question</button>
        </>}
      </Modal>
    </>
  );
}

/* ---------- Virtual Classroom ---------- */
export function Classrooms() {
  const { user, can } = useAuth();
  const isStaff = STAFF.includes(user.role);
  const { data, loading, reload } = useFetch('/comm/classrooms');
  const [room, setRoom] = useState(null);
  const [edit, setEdit] = useState(null);
  const save = async () => {
    const fields = roomFields; const e = validate(fields, edit); if (e) return toast.error(e);
    try { if (edit.id) await api.put('/comm/classrooms/' + edit.id, edit); else await api.post('/comm/classrooms', edit); setEdit(null); reload(); toast.success('Saved'); } catch (er) { toast.error(er); }
  };
  const toggle = async (r) => { await api.put('/comm/classrooms/' + r.id, { is_live: !r.is_live }); reload(); };
  if (room) return <ClassroomRoom room={room} onBack={() => setRoom(null)} />;
  return (
    <>
      <PageHeader title="Virtual Classroom" subtitle="Students join rooms according to the class schedule; tutors communicate with everyone or privately.">
        {isStaff && can('communication', true) && <button className="btn btn-primary" onClick={() => setEdit({ is_live: false })}><Plus size={16} /> New Room</button>}
      </PageHeader>
      {loading ? <Loading /> : !data?.length ? <div className="card"><Empty text="No classrooms" icon={Video} /></div> : (
        <div className="grid g3">
          {data.map((r) => (
            <div key={r.id} className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="row between">{r.is_live ? <Badge color="red"><Radio size={11} /> LIVE</Badge> : <Badge color="gray">Scheduled</Badge>}<span className="tiny faint">{r.messages} messages</span></div>
              <h3>{r.name}</h3>
              <div className="small muted">{r.topic}</div>
              <div className="small">👩‍🏫 {r.teacher_name} · {DAYS[r.schedule_day] || ''} {fmtTime(r.start_time)}–{fmtTime(r.end_time)}</div>
              <div className="row wrap" style={{ marginTop: 'auto' }}>
                <button className="btn btn-primary btn-sm" onClick={() => setRoom(r)}><Users size={14} /> Enter Room</button>
                {isStaff && can('communication', true) && <><button className="btn btn-sm" onClick={() => toggle(r)}>{r.is_live ? 'End live' : 'Go live'}</button><button className="btn btn-ghost btn-sm" onClick={() => setEdit(r)}><Pencil size={14} /></button></>}
              </div>
            </div>
          ))}
        </div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit room' : 'New room'} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
        {edit && <FormFields values={edit} setValues={setEdit} fields={roomFields} />}
      </Modal>
    </>
  );
}
const roomFields = [{ name: 'name', label: 'Room name', required: true }, { name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses', required: true }, { name: 'subject_id', label: 'Subject', type: 'lookup', lookup: 'subjects', lookupParams: (v) => ({ course_id: v.course_id }) }, { name: 'staff_id', label: 'Tutor', type: 'lookup', lookup: 'teachers' },
  { name: 'schedule_day', label: 'Day', type: 'select', options: [1, 2, 3, 4, 5, 6].map((d) => ({ value: d, label: DAYS[d] })) }, { name: 'topic', label: 'Topic' }, { name: 'start_time', label: 'Start', type: 'time' }, { name: 'end_time', label: 'End', type: 'time' }, { name: 'meeting_link', label: 'Video meeting link (Jitsi / Meet / Zoom)', full: true }, { name: 'is_live', label: 'Live', type: 'checkbox', checkLabel: 'Room is live now' }];

function ClassroomRoom({ room, onBack }) {
  const { user } = useAuth();
  const isStaff = STAFF.includes(user.role);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [to, setTo] = useState('');
  const [people, setPeople] = useState([]);
  const box = useRef();
  const last = useRef(0);
  useEffect(() => {
    api.get(`/comm/classrooms/${room.id}/participants`).then(setPeople);
    const load = async () => { const m = await api.get(`/comm/classrooms/${room.id}/messages`, { after: last.current }); if (m.length) { last.current = m[m.length - 1].id; setMsgs((x) => [...x, ...m]); } };
    load(); const t = setInterval(load, 3000); return () => clearInterval(t);
  }, [room.id]);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [msgs]);
  const send = async (e) => { e.preventDefault(); if (!text.trim()) return; try { await api.post(`/comm/classrooms/${room.id}/messages`, { body: text, to_user: to || null }); setText(''); } catch (er) { toast.error(er); } };
  return (
    <>
      <PageHeader title={room.name} subtitle={`${room.topic || ''} · Tutor: ${room.teacher_name}`} crumbs={<a onClick={onBack} style={{ cursor: 'pointer' }}><ArrowLeft size={12} /> All rooms</a>}>
        {room.meeting_link && <a className="btn btn-primary" href={room.meeting_link} target="_blank" rel="noreferrer"><Video size={16} /> Join Video Lecture</a>}
      </PageHeader>
      <div className="card chat" style={{ gridTemplateColumns: '1fr 240px' }}>
        <div className="chat-main">
          <div className="chat-msgs" ref={box}>
            {msgs.map((m) => <div key={m.id} className={`bubble ${m.user_id === user.id ? 'me' : 'them'} ${m.to_user ? 'private' : ''}`}>
              {m.user_id !== user.id && <div className="tiny bold" style={{ color: m.role === 'teacher' ? 'var(--primary)' : undefined }}>{m.user_name}{m.role === 'teacher' && ' (Tutor)'}</div>}
              {m.body}<div className="meta">{m.to_user ? <><Lock size={10} /> private{m.user_id === user.id ? ` to ${m.to_name}` : ''} · </> : ''}{new Date(m.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div></div>)}
            {!msgs.length && <Empty text="No messages yet — start the discussion" />}
          </div>
          <form className="chat-input" onSubmit={send}>
            <select className="input" style={{ width: 170 }} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Everyone</option>
              {isStaff ? people.filter((p) => p.id !== user.id).map((p) => <option key={p.id} value={p.id}>🔒 {p.name}</option>) : <option value="tutor">🔒 Tutor (private)</option>}
            </select>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" /><button className="btn btn-primary"><Send size={16} /></button>
          </form>
        </div>
        <div className="chat-list" style={{ borderRight: 0, borderLeft: '1px solid var(--border)' }}>
          <div className="card-head"><h4>Participants ({people.length})</h4></div>
          {people.map((p) => <div key={p.id + p.role} className="chat-item" style={{ padding: '8px 14px' }}><Avatar name={p.name} size="sm" /><span className="small">{p.name}{p.role === 'teacher' && <Badge color="purple" plain>Tutor</Badge>}</span></div>)}
        </div>
      </div>
    </>
  );
}

/* ---------- Forum ---------- */
export function Forum() {
  const { id } = useParams();
  const nav = useNavigate();

  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [cat, setCat] = useState('');
  const { data, loading } = useFetch(id ? null : '/comm/forum', { q: dq, category: cat });
  const [nt, setNt] = useState(null);
  const create = async () => { try { const t = await api.post('/comm/forum', nt); setNt(null); nav('/app/comm/forum/' + t.id); } catch (e) { toast.error(e); } };
  if (id) return <ForumTopic id={id} />;
  return (
    <>
      <PageHeader title="Discussion Forum" subtitle="Discuss issues, reply and read others' solutions — open to all roles."><button className="btn btn-primary" onClick={() => setNt({ category: 'General' })}><Plus size={16} /> New Topic</button></PageHeader>
      <div className="filters mb"><div className="search-box" style={{ position: 'relative', minWidth: 260 }}><Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-3)' }} /><input className="input" style={{ paddingLeft: 34 }} placeholder="Search topics…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Pills value={cat} onChange={setCat} options={[{ value: '', label: 'All' }, 'General', 'Academics', 'Transport', 'Events', 'Sports', 'Fees']} /></div>
      {loading ? <Loading /> : !data?.length ? <div className="card"><Empty text="No topics yet" /></div> : (
        <div className="card">{data.map((t) => (
          <div key={t.id} className="chat-item" style={{ padding: '16px 20px' }} onClick={() => nav('/app/comm/forum/' + t.id)}>
            <Avatar name={t.author} />
            <div className="grow" style={{ minWidth: 0 }}><div className="row wrap" style={{ gap: 8 }}><b>{t.title}</b>{t.is_solved && <Badge color="green">Solved</Badge>}<Badge color="gray" plain>{t.category}</Badge></div>
              <div className="small muted">{t.author} <span className="faint" style={{ textTransform: 'capitalize' }}>({t.author_role})</span> · {timeAgo(t.created_at)}</div></div>
            <div className="center"><b>{t.replies}</b><div className="tiny faint">replies</div></div>
          </div>
        ))}</div>
      )}
      <Modal open={!!nt} onClose={() => setNt(null)} title="New topic" footer={<><button className="btn" onClick={() => setNt(null)}>Cancel</button><button className="btn btn-primary" disabled={!nt?.title} onClick={create}>Post</button></>}>
        {nt && <FormFields values={nt} setValues={setNt} fields={[{ name: 'title', label: 'Title', required: true, full: true }, { name: 'category', label: 'Category', type: 'select', options: ['General', 'Academics', 'Transport', 'Events', 'Sports', 'Fees'] }, { name: 'body', label: 'Details', type: 'textarea', rows: 5 }]} />}
      </Modal>
    </>
  );
}

function ForumTopic({ id }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const { data: t, loading, reload } = useFetch('/comm/forum/' + id);
  const [reply, setReply] = useState('');
  if (loading || !t) return <Loading />;
  const post = async () => { try { await api.post(`/comm/forum/${id}/replies`, { body: reply }); setReply(''); reload(); } catch (e) { toast.error(e); } };
  const owner = t.user_id === user.id || user.role === 'admin';
  return (
    <>
      <PageHeader title={t.title} crumbs={<Link to="/app/comm/forum">Forum</Link>}>
        {owner && <button className="btn" onClick={async () => { await api.put(`/comm/forum/${id}/solved`); reload(); }}><CircleCheck size={16} /> {t.is_solved ? 'Mark unsolved' : 'Mark solved'}</button>}
        {owner && <button className="btn btn-ghost" style={{ color: 'var(--danger)' }} onClick={async () => { if (await confirmDialog('Delete topic?')) { await api.del('/comm/forum/' + id); nav('/app/comm/forum'); } }}><Trash2 size={16} /></button>}
      </PageHeader>
      <div className="card card-pad mb"><div className="row mb"><Avatar name={t.author} /><div><b>{t.author}</b><div className="tiny faint" style={{ textTransform: 'capitalize' }}>{t.author_role} · {fmtDateTime(t.created_at)}</div></div>{t.is_solved && <Badge color="green">Solved</Badge>}</div><p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{t.body}</p></div>
      <h3 className="mb">{t.replies.length} Replies</h3>
      <div className="grid" style={{ gap: 10 }}>{t.replies.map((r) => <div key={r.id} className="card card-pad"><div className="row" style={{ marginBottom: 8 }}><Avatar name={r.author} size="sm" /><b className="small">{r.author}</b><span className="tiny faint" style={{ textTransform: 'capitalize' }}>{r.author_role} · {timeAgo(r.created_at)}</span></div><div style={{ whiteSpace: 'pre-wrap' }}>{r.body}</div></div>)}</div>
      <div className="card card-pad mt"><textarea className="input" rows={3} placeholder="Write a reply…" value={reply} onChange={(e) => setReply(e.target.value)} /><button className="btn btn-primary mt" disabled={!reply.trim()} onClick={post}><Send size={15} /> Reply</button></div>
    </>
  );
}

/* ---------- Parent–Teacher remarks ---------- */
export function Remarks() {
  const { user } = useAuth();
  const isStaff = STAFF.includes(user.role);
  const [student, setStudent] = useState('');
  const { data, loading, reload } = useFetch('/comm/remarks', { student_id: student });
  const [nr, setNr] = useState(null);
  const [cm, setCm] = useState({});
  const post = async () => { try { await api.post('/comm/remarks', nr); toast.success('Remark posted — parents notified'); setNr(null); reload(); } catch (e) { toast.error(e); } };
  const comment = async (r) => { try { await api.post(`/comm/remarks/${r.id}/comments`, { body: cm[r.id] }); setCm({ ...cm, [r.id]: '' }); reload(); } catch (e) { toast.error(e); } };
  const color = { Remark: 'blue', Suggestion: 'amber', Appreciation: 'green', Warning: 'red' };
  return (
    <>
      <PageHeader title="Parent–Teacher Communication" subtitle={isStaff ? 'Post remarks and suggestions about students; parents can reply.' : "Teachers' remarks and suggestions about your ward. Reply to continue the conversation."}>
        {isStaff && <div style={{ minWidth: 280 }}><LookupSelect lookup="students" value={student} onChange={setStudent} placeholder="Filter by student" /></div>}
        {isStaff && <button className="btn btn-primary" onClick={() => setNr({ remark_type: 'Remark', student_id: student })}><Plus size={16} /> New Remark</button>}
      </PageHeader>
      {loading ? <Loading /> : !data?.length ? <div className="card"><Empty text="No remarks yet" /></div> : (
        <div className="grid">{data.map((r) => (
          <div key={r.id} className="card card-pad">
            <div className="row between wrap"><div className="row"><Badge color={color[r.remark_type]}>{r.remark_type}</Badge><b>{r.title}</b></div><span className="small faint">{fmtDateTime(r.created_at)}</span></div>
            <div className="small muted" style={{ margin: '4px 0 10px' }}>For <b>{r.student_name}</b> ({r.course_name}) · by {r.teacher_name}</div>
            <p style={{ margin: 0 }}>{r.body}</p>
            {r.comments.length > 0 && <div style={{ marginTop: 12, paddingLeft: 14, borderLeft: '3px solid var(--border)' }}>{r.comments.map((c) => <div key={c.id} className="small" style={{ marginBottom: 6 }}><b>{c.author}</b> <span className="faint" style={{ textTransform: 'capitalize' }}>({c.role})</span>: {c.body} <span className="tiny faint">{timeAgo(c.created_at)}</span></div>)}</div>}
            {user.role !== 'student' && <div className="row mt" style={{ marginTop: 10 }}><input className="input input-sm" placeholder="Write a comment…" value={cm[r.id] || ''} onChange={(e) => setCm({ ...cm, [r.id]: e.target.value })} /><button className="btn btn-sm" disabled={!cm[r.id]} onClick={() => comment(r)}>Reply</button></div>}
          </div>
        ))}</div>
      )}
      <Modal open={!!nr} onClose={() => setNr(null)} title="New remark" footer={<><button className="btn" onClick={() => setNr(null)}>Cancel</button><button className="btn btn-primary" onClick={post}>Post</button></>}>
        {nr && <FormFields values={nr} setValues={setNr} fields={[{ name: 'student_id', label: 'Student', type: 'lookup', lookup: 'students', required: true, full: true }, { name: 'remark_type', label: 'Type', type: 'select', options: ['Remark', 'Suggestion', 'Appreciation', 'Warning'] }, { name: 'title', label: 'Title' }, { name: 'body', label: 'Remark', type: 'textarea', required: true }]} />}
      </Modal>
    </>
  );
}

export { ExternalLink };

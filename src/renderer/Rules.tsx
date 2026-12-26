import { useEffect, useState, type FormEvent } from 'react';
import { ChevronRight, CircleAlert, Filter, List, Pencil, Plus, RotateCcw, Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { tripFields, type Category, type ItemTemplate, type TemplateInput } from '../shared/model';
import { quantity } from '../shared/quantity';
import { operators, parseRules, serializeRules, type Condition, type RuleField, type RuleGroups, type RuleOperator } from '../shared/rules';
import { api } from './api';
import { loadRulesView, saveSetting } from './settings';
import { ErrorLine, Modal, showError } from './ui';

const newCondition: Condition = { field: 'climate', operator: 'eq', value: 'warm' };
const numericOperators = new Set(['gt', 'lt', 'gte', 'lte']);
const durationLabels = { weekend: 'Weekend or shorter', week: 'Week or two weeks', extended: 'Month or extended' };

function valuesFor(field: RuleField): Record<string, string> {
  if (field === 'days') return {};
  if (field === 'duration') return { ...tripFields.duration.values, ...durationLabels };
  return tripFields[field].values;
}

function fieldLabel(field: RuleField) {
  return field === 'days' ? 'Packing days' : tripFields[field].label;
}

function ruleSummary(json: string | null) {
  try {
    const groups = parseRules(json);
    if (!groups.length) return 'Always';
    return groups.map(group => group.map(rule => {
      const values = Array.isArray(rule.value) ? rule.value : [rule.value];
      const labels = valuesFor(rule.field);
      return `${fieldLabel(rule.field)} ${operators[rule.operator]} ${values.map(value => labels[value] ?? value).join(', ')}`;
    }).join(' and ')).join(' or ');
  } catch { return 'Invalid legacy rule'; }
}

export function Rules({ categories, changed }: { categories: Category[]; changed: () => Promise<void> }) {
  const [templates, setTemplates] = useState<ItemTemplate[] | null>(null);
  const [category, setCategory] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [editor, setEditor] = useState<number | 'new' | null>(null);
  const [reset, setReset] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setTemplates(await api.listTemplates());
  }

  useEffect(() => {
    void load().catch(error => setError(showError(error)));
    void loadRulesView().then(view => setAdvanced(view === 'advanced'), error => setError(showError(error)));
  }, []);
  const selected = templates?.find(template => template.id === editor);
  const search = query.trim().toLowerCase();
  const matchingCategories = new Set(categories.filter(entry => entry.name.toLowerCase().includes(search)).map(entry => entry.id));
  const list = (templates ?? []).filter(template => (category === null || template.category_id === category)
    && (matchingCategories.has(template.category_id) || template.name.toLowerCase().includes(search)));

  function setMode(value: boolean) {
    setAdvanced(value);
    void saveSetting('packmate-rules-view', value ? 'advanced' : 'simple').catch(error => setError(showError(error)));
    setEditor(null);
  }

  async function refreshTemplates() {
    setEditor(null);
    try { await Promise.all([load(), changed()]); }
    catch (error) { setError(showError(error)); }
  }

  const form = editor !== null && <TemplateForm key={editor} categories={categories} category={category}
    template={selected} close={() => setEditor(null)}
    save={async input => { await api.saveTemplate(selected?.id ?? null, input); await refreshTemplates(); }}
    remove={async id => { await api.deleteTemplate(id); await refreshTemplates(); }} />;

  return <>
    <header className="page-head">
      <div><h1>Packing rules</h1><p className="subline">{templates?.length ?? 0} item templates <span>·</span> {categories.length} categories</p></div>
      <div className="toolbar-end">
        <button onClick={() => setReset(true)}><RotateCcw size={14} /> Reset defaults</button>
        <button className="primary" disabled={categories.length === 0} onClick={() => setEditor('new')}><Plus size={15} /> New template</button>
      </div>
    </header>
    <div className="toolbar">
      <label className="search"><Search size={15} /><input type="search" aria-label="Search templates" placeholder="Search templates" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="segmented" aria-label="Rules view">
        <button aria-pressed={!advanced} onClick={() => setMode(false)}><List size={14} /> Simple</button>
        <button aria-pressed={advanced} onClick={() => setMode(true)}><SlidersHorizontal size={14} /> Advanced</button>
      </div>
    </div>
    <ErrorLine error={error} />
    <div className={advanced && editor !== null ? 'rule-layout with-editor' : 'rule-layout'}>
      <nav className="category-nav" aria-label="Template categories">
        <button className="quiet" aria-pressed={category === null} onClick={() => setCategory(null)}>All categories <span className="mono">{templates?.length ?? 0}</span></button>
        {categories.map(entry => <button className="quiet" key={entry.id} aria-pressed={category === entry.id} onClick={() => setCategory(entry.id)}>
          {entry.name} <span className="mono">{entry.item_count}</span>
        </button>)}
      </nav>
      <section className="rule-table" aria-label="Item templates">
        <div className="rule-columns table-head"><span>Template</span><span>Quantity</span><span>Applies when</span><span /></div>
        {templates === null ? <p className="empty compact">Loading templates…</p> : list.length === 0 ? <p className="empty compact">No matching templates.</p> : list.map(template => {
          const summary = ruleSummary(template.conditions);
          return <button className="quiet rule-columns rule-record" key={template.id}
            onClick={() => setEditor(template.id)} aria-pressed={editor === template.id}>
            <span><strong>{template.name}</strong>{template.is_essential && <CircleAlert size={13} className="essential" aria-label="Essential" />}
              {template.is_user_created && <small className="muted">Custom</small>}</span>
            <code title={template.quantity_expression}>{template.quantity_expression}</code>
            <span className="rule-text muted" title={summary}>{summary}</span>
            {advanced ? <ChevronRight size={14} /> : <Pencil size={13} />}
          </button>;
        })}
      </section>
      {advanced && form && <aside className="rule-editor"><header><h2>{selected ? 'Edit template' : 'New template'}</h2>
        <button className="icon quiet" aria-label="Close editor" onClick={() => setEditor(null)}><X /></button></header>{form}</aside>}
    </div>
    {!advanced && form && <Modal title={selected ? 'Edit template' : 'New template'} close={() => setEditor(null)}>{form}</Modal>}
    {reset && <ResetTemplates close={() => setReset(false)} after={refreshTemplates} />}
  </>;
}

function TemplateForm({ template, categories, category, close, save, remove }: {
  template?: ItemTemplate; categories: Category[]; category: number | null; close: () => void;
  save: (template: TemplateInput) => Promise<void>; remove: (id: number) => Promise<void>;
}) {
  const [input, setInput] = useState<TemplateInput>(() => template ?? {
    category_id: category ?? categories[0]?.id ?? 0, name: '', quantity_expression: '1', is_essential: false, conditions: null, notes: null,
  });
  const categoryId = input.category_id || categories[0]?.id || 0;
  const [raw, setRaw] = useState(() => {
    try { parseRules(input.conditions); return false; } catch { return true; }
  });
  const [json, setJson] = useState(input.conditions ?? '');
  const [groups, setGroups] = useState<RuleGroups>(() => {
    try { return parseRules(input.conditions); } catch { return []; }
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  async function commit(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (error) { setError(showError(error)); setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void commit(() => save({ ...input, category_id: categoryId, conditions: raw ? json.trim() || null : serializeRules(groups) }));
  }

  function editJson() {
    setError(null);
    if (!raw) { setJson(serializeRules(groups) ?? ''); setRaw(true); return; }
    try { setGroups(parseRules(json.trim() || null)); setRaw(false); }
    catch (error) { setError(showError(error)); }
  }

  function updateRule(groupIndex: number, index: number, next: Condition | null) {
    setGroups(current => current.map((group, i) => i === groupIndex
      ? group.flatMap((condition, j) => j !== index ? [condition] : next ? [next] : []) : group).filter(group => group.length));
  }

  return <form className="form" onSubmit={submit}>
    <label>Template name<input required autoFocus value={input.name} onChange={event => setInput({ ...input, name: event.target.value })} /></label>
    <label>Category<select value={categoryId} onChange={event => setInput({ ...input, category_id: Number(event.target.value) })}>
      {categories.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
    </select></label>
    <label>Quantity expression<input className="mono" required value={input.quantity_expression}
      onChange={event => setInput({ ...input, quantity_expression: event.target.value })} /></label>
    <small className="muted">At 7 packing days: {quantity(input.quantity_expression, 7)}. Try {'{days} + 1'} or {'min({days}, 7)'}.</small>
    <label className="checkbox"><input type="checkbox" checked={input.is_essential}
      onChange={event => setInput({ ...input, is_essential: event.target.checked })} /> Essential</label>
    <label>Notes<textarea rows={2} value={input.notes ?? ''} onChange={event => setInput({ ...input, notes: event.target.value || null })} /></label>
    <section className="rule-conditions" aria-label="Conditions">
      <header><h3><Filter size={14} /> Conditions</h3><button type="button" onClick={editJson}>{raw ? 'Visual editor' : 'Edit JSON'}</button></header>
      {raw ? <label>Condition JSON<textarea className="mono" rows={5} value={json} onChange={event => setJson(event.target.value)} /></label> : <>
        {groups.length === 0 && <p className="muted">Always include this item.</p>}
        {groups.map((group, i) => <div className="condition-group" key={i}>
          <span className="muted">{i === 0 ? 'If all match' : 'Or if all match'}</span>
          {group.map((condition, j) => <ConditionRow key={j} condition={condition} change={value => updateRule(i, j, value)} />)}
          <button type="button" onClick={() => setGroups(current => current.map((value, index) => index === i ? [...value, newCondition] : value))}><Plus size={14} /> Add condition</button>
        </div>)}
        <button type="button" onClick={() => setGroups(current => [...current, [newCondition]])}><Plus size={14} /> {groups.length ? 'Add alternative group' : 'Add condition'}</button>
      </>}
    </section>
    <ErrorLine error={error} />
    {confirm && <p className="error">Remove this template from future trips?</p>}
    <footer className="modal-actions">
      {template?.is_user_created && <button type="button" className="danger push-left" disabled={busy} onClick={() => {
        if (confirm) void commit(() => remove(template.id)); else setConfirm(true);
      }}><Trash2 size={14} /> {confirm ? 'Confirm removal' : 'Remove'}</button>}
      <button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>Save template</button>
    </footer>
  </form>;
}

function ConditionRow({ condition, change }: { condition: Condition; change: (value: Condition | null) => void }) {
  const fieldValues = valuesFor(condition.field);
  const values = Array.isArray(condition.value) ? condition.value : [condition.value];
  const numeric = condition.field === 'days' || numericOperators.has(condition.operator);
  const multi = condition.operator === 'in' || condition.operator === 'not_in';
  const fallback = condition.field === 'days' ? '1' : Object.keys(fieldValues)[0] ?? '';
  const unknown = [...new Set(values.filter(value => !Object.hasOwn(fieldValues, value)))];
  return <div className="condition-row">
    <select aria-label="Condition field" value={condition.field} onChange={event => {
      const field = event.target.value as RuleField;
      change({ field, operator: 'eq', value: field === 'days' ? '1' : Object.keys(valuesFor(field))[0] ?? '' });
    }}>
      {[...Object.keys(tripFields), 'days'].map(value => <option key={value} value={value}>{fieldLabel(value as RuleField)}</option>)}
    </select>
    <select aria-label="Condition operator" value={condition.operator} onChange={event => {
      const operator = event.target.value as RuleOperator;
      let value: Condition['value'] = values[0] ?? fallback;
      if (operator === 'in' || operator === 'not_in') value = values.length ? values : [fallback];
      if (numericOperators.has(operator) && !/^\d+$/.test(String(value))) value = '1';
      change({ ...condition, operator, value });
    }}>{Object.entries(operators).filter(([value]) => condition.field === 'days' || !numericOperators.has(value) || value === condition.operator).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>
    {numeric ? <input aria-label="Condition value" value={values.join(',')} onChange={event => change({
      ...condition, value: multi ? event.target.value.split(',').map(value => value.trim()) : event.target.value,
    })} /> : <select aria-label="Condition value" value={multi ? values : values[0] ?? ''} multiple={multi} onChange={event => change({
      ...condition, value: multi ? Array.from(event.currentTarget.selectedOptions, option => option.value) : event.target.value,
    })}>
      {Object.entries(fieldValues).concat(unknown.map(value => [value, value])).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
    </select>}
    <button type="button" className="icon quiet" aria-label="Remove condition" onClick={() => change(null)}><X /></button>
  </div>;
}

export function ResetTemplates({ close, after }: { close: () => void; after: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function reset() {
    setBusy(true);
    try { await api.resetTemplates(); await after(); close(); }
    catch (error) { setError(showError(error)); setBusy(false); }
  }
  return <Modal title="Reset packing rules?" close={busy ? () => undefined : close}>
    <div className="form"><p>This restores the built-in item templates and removes custom templates. Saved trip checklists keep their items.</p>
      <ErrorLine error={error} /><footer className="modal-actions"><button disabled={busy} onClick={close}>Cancel</button>
        <button className="danger" disabled={busy} onClick={() => void reset()}>Reset templates</button></footer>
    </div>
  </Modal>;
}

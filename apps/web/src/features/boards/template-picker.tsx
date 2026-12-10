import { BOARD_TEMPLATES, type BoardTemplate, type BoardTemplateId } from '@contracts';

export function TemplatePicker({ value, onChange }: {value:BoardTemplateId;onChange:(template:BoardTemplate)=>void}) {
  return <fieldset className="boards-fieldset board-template-picker"><legend>수업 템플릿</legend><div className="board-template-options">
    {BOARD_TEMPLATES.map(template => <button type="button" key={template.id} aria-pressed={value === template.id} onClick={() => onChange(template)}>
      <strong>{template.title}</strong>{' '}<span>{template.sections.join(' · ')}</span>
    </button>)}
  </div></fieldset>;
}

// Shared section heading of the landing: small label, title and one lead sentence.
export default function SectionHead({ label, title, lead, id }: { label: string; title: React.ReactNode; lead?: React.ReactNode; id?: string }) {
  return (
    <div className="lv-head">
      <div className="lv-eyebrow">{label}</div>
      <h2 id={id} className="lv-h2">{title}</h2>
      {lead && <p className="lv-lead">{lead}</p>}
    </div>
  );
}

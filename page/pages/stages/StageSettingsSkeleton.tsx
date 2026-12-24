// The settings' loading placeholder (owner, 2026-12-24): their own sections and fields, with the board skeleton's shimmer.
import "./stage-settings.css";
import "./task-skeleton.css";

const Bar = ({ width, height }: { width: string; height?: number }) => <span className="comp-task-skeleton__bar" style={{ width, height }} />;
const Field = ({ label, width = "100%", height = 32 }: { label: string; width?: string; height?: number }) => (
  <div className="comp-stage-settings__field"><Bar width={label} /><Bar width={width} height={height} /></div>
);

export function StageSettingsSkeleton() {
  return (
    <div className="comp-stage-settings comp-stage-settings-skeleton" role="status" aria-label="Loading the settings">
      <div className="comp-stage-settings__section">
        <Bar width="64px" height={12} />
        <Field label="76px" />
        <Field label="72px" height={76} />
        <Field label="78px" width="192px" />
      </div>
      <div className="comp-stage-settings__section">
        <Bar width="52px" height={12} />
        {["88px", "120px", "72px"].map((width) => <div key={width} className="comp-stage-settings-skeleton__row"><span className="comp-task-skeleton__dot" /><Bar width={width} /></div>)}
      </div>
      <div className="comp-stage-settings__section">
        <Bar width="56px" height={12} />
        <Field label="70px" width="192px" />
      </div>
    </div>
  );
}

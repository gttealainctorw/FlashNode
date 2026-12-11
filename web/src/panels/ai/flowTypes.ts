import type { PinValidator, SecretInput } from '../../lib/ai';
import type { ConfigField, Detection, ProjectPlan, RepoSnapshot } from '../../lib/contracts';

/** What every assistant flow receives from `ProjectAssistant`. */
export interface FlowProps {
  snapshot: RepoSnapshot;
  detection: Detection;
  plan?: ProjectPlan;
  chip?: string;
  validatePin: PinValidator;
  secrets?: readonly SecretInput[];
  onApplyEdits?: (files: { path: string; content: string }[]) => void;
  onConfigFields?: (fields: ConfigField[]) => void;
}

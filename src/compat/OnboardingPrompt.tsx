import { forwardRef, type ReactNode } from "react";
import { Plus } from "lucide-react";

interface OnboardingPromptProps {
  /** Icon rendered inside the badge (e.g. <PlaceIcon size={24} />) */
  icon: ReactNode;
  /** Optional heading */
  title?: string;
  /** Optional description paragraph */
  description?: string;
  /** Custom section rendered between description and button */
  children?: ReactNode;
  /** CTA button label — button hidden when omitted */
  buttonLabel?: string;
  /** CTA button click handler */
  onButtonClick?: () => void;
  /** Additional class on the outermost wrapper */
  className?: string;
}

/**
 * Universal onboarding / empty-state prompt.
 *
 * Follows the standard RightPlace onboarding pattern:
 * icon badge → title → description → custom section → CTA button.
 *
 * Accepts a forwarded ref so callers can attach `useOnboardingActive()`.
 */
const OnboardingPrompt = forwardRef<HTMLDivElement, OnboardingPromptProps>(
  function OnboardingPrompt(
    { icon, title, description, children, buttonLabel, onButtonClick, className },
    ref,
  ) {
    return (
      <div
        ref={ref}
        className={`comp-onboarding-prompt relative w-full h-full flex items-center justify-center overflow-hidden ${className ?? ""}`}
      >
        <div className="comp-onboarding-prompt__inner relative z-10 flex flex-col items-center gap-5 max-w-[380px] text-center px-6">
          {/* Icon badge */}
          <div className="comp-onboarding-prompt__icon flex items-center justify-center w-14 h-14 rounded-2xl bg-foreground/[0.06] border border-border/30 backdrop-blur-sm">
            {icon}
          </div>

          {/* Text */}
          {(title || description) && (
            <div className="comp-onboarding-prompt__text flex flex-col gap-2">
              {title && (
                <h2 className="comp-onboarding-prompt__title font-semibold tracking-tight">
                  {title}
                </h2>
              )}
              {description && (
                <p className="comp-onboarding-prompt__desc leading-relaxed opacity-70">
                  {description}
                </p>
              )}
            </div>
          )}

          {/* Custom section */}
          {children}

          {/* CTA button */}
          {buttonLabel && (
            <button
              onClick={onButtonClick}
              className="comp-onboarding-prompt__btn flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-foreground/[0.06] hover:bg-foreground/10 font-medium"
            >
              <Plus size={13} />
              {buttonLabel}
            </button>
          )}
        </div>
      </div>
    );
  },
);

export default OnboardingPrompt;

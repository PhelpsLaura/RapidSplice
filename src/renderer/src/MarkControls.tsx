import { memo, useId } from 'react'
import { isValidRange, MIN_CLIP_SECONDS } from '../../shared/clips'
import { canAddClip, canSwap, type Marks } from './marks'
import { formatDuration, formatTimestamp } from './time'

interface Props {
  marks: Marks | null // null with no file open
  duration: number // 0 with no file open
  onMarkIn: () => void
  onMarkOut: () => void
  onSwap: () => void
  onAddClip: () => void
}

const INVALID_RANGE_TOOLTIP = `Out point must be at least ${MIN_CLIP_SECONDS} seconds after In point.`
const OUT_OF_BOUNDS_TOOLTIP = 'In and Out must be within the video.'
const SWAP_LABEL = 'Swap In and Out'

// Disabled (no file) takes precedence over invalid (Out less than 10 ms after
// In, or either mark outside the video), so with no file nothing is drawn in
// the invalid style. When both checks fail, the range message is shown, since
// fixing the order comes first.
// Memoized: Player re-renders every frame during playback, but these props
// only change when the marks do.
const MarkControls = memo(function MarkControls({
  marks,
  duration,
  onMarkIn,
  onMarkOut,
  onSwap,
  onAddClip
}: Props): React.JSX.Element {
  const tooltipId = useId()
  const disabled = marks === null
  const inPoint = marks?.inPoint ?? 0
  const outPoint = marks?.outPoint ?? 0
  const invalid = !disabled && !canAddClip(inPoint, outPoint, duration)
  const invalidClass = invalid ? ' invalid' : ''
  const tooltip = isValidRange(inPoint, outPoint) ? OUT_OF_BOUNDS_TOOLTIP : INVALID_RANGE_TOOLTIP
  const showSwap = !disabled && canSwap(inPoint, outPoint, duration)

  return (
    <>
      <MarkButton
        label="In"
        shortcut="I"
        time={inPoint}
        disabled={disabled}
        className={invalidClass}
        onClick={onMarkIn}
      />
      {/* Always rendered, so the row keeps its layout when the button comes and goes */}
      <div className="swap-slot">
        {showSwap && (
          <button
            className="btn swap-btn"
            aria-label={SWAP_LABEL}
            title={SWAP_LABEL}
            onClick={onSwap}
          >
            ⇄
          </button>
        )}
      </div>
      <MarkButton
        label="Out"
        shortcut="O"
        time={outPoint}
        disabled={disabled}
        className={invalidClass}
        onClick={onMarkOut}
      />
      <div className={`clip-duration-badge${invalidClass}`}>
        {formatDuration(outPoint - inPoint)}
      </div>
      {/* The wrapper's :hover shows the tooltip, since the disabled button
          itself takes no pointer events */}
      <div className="tooltip-wrap">
        <button
          className="btn btn-primary"
          disabled={disabled || invalid}
          aria-describedby={invalid ? tooltipId : undefined}
          onKeyDown={ignoreHeldEnter}
          onClick={onAddClip}
        >
          Add Clip
        </button>
        {invalid && (
          <div className="tooltip" role="tooltip" id={tooltipId}>
            {tooltip}
          </div>
        )}
      </div>
    </>
  )
})

// Chromium clicks a focused button on every repeated keydown of a held Enter,
// which would add dozens of clips (and start as many thumbnail extractions) a
// second. Only the repeats are stopped, so each separate press still adds one.
function ignoreHeldEnter(event: React.KeyboardEvent<HTMLButtonElement>): void {
  if (event.key === 'Enter' && event.repeat) event.preventDefault()
}

interface MarkButtonProps {
  label: string
  shortcut: string
  time: number
  disabled: boolean
  className: string
  onClick: () => void
}

function MarkButton({
  label,
  shortcut,
  time,
  disabled,
  className,
  onClick
}: MarkButtonProps): React.JSX.Element {
  return (
    <button
      className={`mark-btn${className}`}
      disabled={disabled}
      aria-keyshortcuts={shortcut}
      onClick={onClick}
    >
      <span className="mark-btn-top">
        <span className="mark-btn-label">{label}</span>
        <span className="mark-btn-time">{formatTimestamp(time)}</span>
      </span>
      <span className="mark-btn-hint">
        Press <kbd>{shortcut}</kbd> to set
      </span>
    </button>
  )
}

export default MarkControls

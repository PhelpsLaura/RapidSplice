import { memo, useId } from 'react'
import { canSwap, isValidRange } from './marks'
import { formatDuration, formatTimestamp } from './time'

interface Props {
  marks: { inPoint: number; outPoint: number } | null // null with no file open
  onMarkIn: () => void
  onMarkOut: () => void
  onSwap: () => void
  onAddClip: () => void
}

const INVALID_RANGE = 'Out point must be at least 0.01s after In point'
const SWAP = 'Swap In and Out'

// The right-hand part of the playback controls row: In, swap, Out, the
// pending clip's duration and Add Clip. Disabled (no file) takes precedence over
// invalid (Out less than 10 ms after In), so with no file nothing is drawn in the invalid style.
// Memoised: Player re-renders every frame during playback, but these props
// only change when the marks do.
const MarkControls = memo(function MarkControls({
  marks,
  onMarkIn,
  onMarkOut,
  onSwap,
  onAddClip
}: Props): React.JSX.Element {
  const tooltipId = useId()
  const disabled = marks === null
  const inPoint = marks?.inPoint ?? 0
  const outPoint = marks?.outPoint ?? 0
  const invalid = !disabled && !isValidRange(inPoint, outPoint)
  const invalidClass = invalid ? ' invalid' : ''
  const showSwap = !disabled && canSwap(inPoint, outPoint)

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
      {/* Always there, so the row doesn't shift when the button comes and goes */}
      <div className="swap-slot">
        {showSwap && (
          <button className="btn swap-btn" aria-label={SWAP} title={SWAP} onClick={onSwap}>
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
            {INVALID_RANGE}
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
        press <kbd>{shortcut}</kbd> to set
      </span>
    </button>
  )
}

export default MarkControls

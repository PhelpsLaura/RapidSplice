interface Props {
  fileName: string | null // null with no file open
  error: string | null // the unplayable-file message
  onOpen: () => void
}

function Toolbar({ fileName, error, onOpen }: Props): React.JSX.Element {
  return (
    <header className="toolbar">
      <button className="btn" onClick={onOpen}>
        Open
      </button>
      <span className="toolbar-label">In player:</span>
      {fileName === null ? (
        <span className="filename-badge empty">No file open</span>
      ) : (
        <span className="filename-badge" title={fileName}>
          {fileName}
        </span>
      )}
      {/* With no file open, the open modal shows the error instead */}
      {fileName !== null && error !== null && <span className="toolbar-error">{error}</span>}
    </header>
  )
}

export default Toolbar

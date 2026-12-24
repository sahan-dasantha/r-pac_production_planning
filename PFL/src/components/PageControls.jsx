// Buttons to move between the pages of a long table
function PageControls({ page, totalPages, firstShown, lastShown, total, onPageChange }) {
  return (
    <div className="pagination">
      <span>
        Showing {firstShown.toLocaleString()} to {lastShown.toLocaleString()} of{" "}
        {total.toLocaleString()}
      </span>
      <span className="pagination-controls">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => onPageChange(1)}
          disabled={page === 1}
        >
          First
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => onPageChange(page - 1)}
          disabled={page === 1}
        >
          Previous
        </button>
        <span>
          Page {page.toLocaleString()} of {totalPages.toLocaleString()}
        </span>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => onPageChange(page + 1)}
          disabled={page === totalPages}
        >
          Next
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => onPageChange(totalPages)}
          disabled={page === totalPages}
        >
          Last
        </button>
      </span>
    </div>
  )
}

export default PageControls
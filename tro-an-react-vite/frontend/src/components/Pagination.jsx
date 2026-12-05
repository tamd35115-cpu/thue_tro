export default function Pagination({
  pagination,
  onPageChange,
  className = '',
}) {
  const page = Number(pagination?.page || 1);
  const totalPages = Number(pagination?.totalPages || 1);

  if (totalPages <= 1) return null;

  return (
    <nav className={`pagination ${className}`.trim()} aria-label="Phân trang">
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        ← Trước
      </button>
      <span>
        Trang <b>{page}</b> / {totalPages}
      </span>
      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
      >
        Sau →
      </button>
    </nav>
  );
}

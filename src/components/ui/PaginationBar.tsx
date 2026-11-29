import { TABLE_PAGINATION_SIZE } from '../../contracts/constants';

interface PaginationBarProps {
  page: number;
  totalItems: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
}

export function PaginationBar({
  page,
  totalItems,
  pageSize = TABLE_PAGINATION_SIZE,
  onPageChange,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems <= pageSize) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);

  return (
    <div className="px-4 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="text-gray-500 font-bold">
        عرض <strong className="text-gray-800">{start}</strong>–<strong className="text-gray-800">{end}</strong> من{' '}
        <strong className="text-gray-800">{totalItems}</strong> سجل
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="btn btn-secondary btn-sm"
        >
          السابق
        </button>
        <span className="px-2.5 font-mono font-extrabold text-gray-700">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="btn btn-secondary btn-sm"
        >
          التالي
        </button>
      </div>
    </div>
  );
}

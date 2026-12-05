import { useCallback, useEffect, useState } from 'react';
import { unwrapData, unwrapList, unwrapPagination } from '../services/api.js';

/**
 * Hook phân trang phía server dùng chung cho các danh sách.
 * fetchPage nhận { page, limit } và trả về response theo chuẩn API của Trọ An.
 */
export default function useServerPagination({
  fetchPage,
  limit = 10,
  enabled = true,
  initialPage = 1,
}) {
  const [items, setItems] = useState([]);
  const [data, setData] = useState(null);
  const [page, setPage] = useState(initialPage);
  const [pagination, setPagination] = useState({
    page: initialPage,
    limit,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(Boolean(enabled));
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    setLoading(true);
    setError('');

    const load = async () => {
      try {
        const result = await fetchPage({ page, limit });
        const list = unwrapList(result);
        const responseData = unwrapData(result);
        const serverPagination = unwrapPagination(result);
        const total = Number(serverPagination?.total ?? list.length);
        const totalPages = Number(
          serverPagination?.totalPages ?? Math.ceil(total / limit),
        );
        const nextPagination = {
          page: Number(serverPagination?.page ?? page),
          limit: Number(serverPagination?.limit ?? limit),
          total,
          totalPages,
        };

        if (!active) return;
        setData(responseData);
        setPagination(nextPagination);

        // Nếu xóa bản ghi cuối cùng của trang cuối, tự lùi về trang hợp lệ.
        if (page > Math.max(1, totalPages)) {
          setItems([]);
          setPage(Math.max(1, totalPages));
          return;
        }

        setItems(list);
      } catch (requestError) {
        if (!active) return;
        setItems([]);
        setData(null);
        setError(requestError?.message || 'Không thể tải danh sách.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [fetchPage, page, limit, enabled, reloadKey]);

  const changePage = useCallback((nextPage) => {
    const maxPage = Math.max(1, Number(pagination?.totalPages) || 1);
    const safePage = Math.min(maxPage, Math.max(1, Number(nextPage) || 1));
    setPage(safePage);
  }, [pagination?.totalPages]);

  const refresh = useCallback(() => {
    setReloadKey((current) => current + 1);
  }, []);

  const resetPage = useCallback(() => {
    setPage(1);
  }, []);

  return {
    items,
    setItems,
    data,
    page,
    pagination,
    loading,
    error,
    changePage,
    refresh,
    resetPage,
  };
}

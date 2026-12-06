import { useCallback, useEffect, useState } from 'react';
import { normalizeRoom, unwrapData } from '../services/api.js';
import { dateText, fullMoney, money } from '../utils/format.js';
import Pagination from '../components/Pagination.jsx';
import useServerPagination from '../hooks/useServerPagination.js';

const ROOM_FILTERS = {
  keyword: '', status: '', booking_status: '', province: '', from: '', to: '', sort: 'newest',
};

const USER_FILTERS = {
  keyword: '', role: '', account_status: '', from: '', to: '',
};

const INVOICE_FILTERS = {
  keyword: '', status: '', transaction_status: '', from: '', to: '', sort: 'newest',
};

function makeQuery(page, limit, filters) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });

  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value !== null && value !== undefined) {
      params.set(key, value);
    }
  });

  return params.toString();
}

function formatDateTime(value) {
  if (!value) return '—';

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('vi-VN');
}

function roomStatus(status) {
  const labels = {
    pending: ['Chờ duyệt', 'warning'],
    approved: ['Đã duyệt', 'success'],
    rejected: ['Từ chối', 'danger'],
    hidden: ['Đã ẩn', 'muted'],
  };

  return labels[status] || [status || 'Không rõ', 'muted'];
}

// Phân biệt trạng thái phòng và trạng thái thanh toán hóa đơn.
function bookingStatus(status, paymentStatus) {
  if (status === 'reserved' && paymentStatus === 'paid') {
    return ['Đã đặt cọc', 'success'];
  }

  const labels = {
    available: ['Còn trống', 'success'],
    reserved: ['Đang giữ chỗ', 'warning'],
    rented: ['Đã cho thuê', 'info'],
  };

  return labels[status] || ['Chưa xác định', 'muted'];
}

function invoiceStatus(status) {
  const labels = {
    pending: ['Chờ thanh toán', 'warning'],
    paid: ['Đã thanh toán', 'success'],
    expired: ['Hết hạn', 'muted'],
    cancelled: ['Đã hủy', 'muted'],
    refund_pending: ['Cần đối soát', 'danger'],
  };

  return labels[status] || [status || 'Không rõ', 'muted'];
}

function userStatus(status) {
  return status === 'locked'
    ? ['Đã khóa', 'danger']
    : ['Hoạt động', 'success'];
}

function transactionStatus(status) {
  const labels = {
    pending: ['Đang xử lý', 'warning'],
    success: ['Thành công', 'success'],
    failed: ['Thất bại', 'danger'],
    cancelled: ['Đã hủy', 'muted'],
    not_started: ['Chưa thanh toán', 'muted'],
  };

  return labels[status] || ['Chưa thanh toán', 'muted'];
}

function StatusPill({ value, kind = 'room', paymentStatus }) {
  const [label, tone] = kind === 'booking'
    ? bookingStatus(value, paymentStatus)
    : kind === 'invoice'
      ? invoiceStatus(value)
      : kind === 'transaction'
        ? transactionStatus(value || 'not_started')
        : kind === 'user'
          ? userStatus(value)
          : roomStatus(value);

  return (
    <span className={`admin-status admin-status-${tone}`}>
      {label}
    </span>
  );
}

function FilterField({ label, children }) {
  return (
    <label className="admin-filter-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function FilterChips({ value, options, onChange }) {
  return (
    <div
      className="admin-filter-chips"
      role="group"
      aria-label="Lọc nhanh theo trạng thái"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? 'active' : ''}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function EmptyState({ title, description }) {
  return (
    <div className="admin-empty-state">
      <span className="admin-empty-icon">⌕</span>
      <b>{title}</b>
      <p>{description}</p>
    </div>
  );
}

export default function AdminPage({ user, api, notify }) {
  const [dashboard, setDashboard] = useState({
    users: 0,
    rooms: 0,
    pending_rooms: 0,
    pending_invoices: 0,
  });

  const [dashboardError, setDashboardError] = useState('');
  const [tab, setTab] = useState('rooms');
  const [busyKey, setBusyKey] = useState('');
  const [detail, setDetail] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [moderationNote, setModerationNote] = useState('');
  const [dialogError, setDialogError] = useState('');

  const [roomFilters, setRoomFilters] = useState(ROOM_FILTERS);
  const [userFilters, setUserFilters] = useState(USER_FILTERS);
  const [invoiceFilters, setInvoiceFilters] = useState(INVOICE_FILTERS);

  const [appliedRoomFilters, setAppliedRoomFilters] = useState(ROOM_FILTERS);
  const [appliedUserFilters, setAppliedUserFilters] = useState(USER_FILTERS);
  const [appliedInvoiceFilters, setAppliedInvoiceFilters] = useState(INVOICE_FILTERS);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedRoomFilters(roomFilters);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [roomFilters]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedUserFilters(userFilters);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [userFilters]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedInvoiceFilters(invoiceFilters);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [invoiceFilters]);

  const fetchRooms = useCallback(
    ({ page, limit }) =>
      api.get(`/admin/rooms?${makeQuery(page, limit, appliedRoomFilters)}`),
    [api, appliedRoomFilters],
  );

  const fetchUsers = useCallback(
    ({ page, limit }) =>
      api.get(`/admin/users?${makeQuery(page, limit, appliedUserFilters)}`),
    [api, appliedUserFilters],
  );

  const fetchInvoices = useCallback(
    ({ page, limit }) =>
      api.get(`/admin/invoices?${makeQuery(page, limit, appliedInvoiceFilters)}`),
    [api, appliedInvoiceFilters],
  );

  const roomsPage = useServerPagination({
    fetchPage: fetchRooms,
    limit: 10,
    enabled: tab === 'rooms',
  });

  const usersPage = useServerPagination({
    fetchPage: fetchUsers,
    limit: 10,
    enabled: tab === 'users',
  });

  const invoicesPage = useServerPagination({
    fetchPage: fetchInvoices,
    limit: 10,
    enabled: tab === 'invoices',
  });

  useEffect(() => {
    roomsPage.resetPage();
  }, [appliedRoomFilters, roomsPage.resetPage]);

  useEffect(() => {
    usersPage.resetPage();
  }, [appliedUserFilters, usersPage.resetPage]);

  useEffect(() => {
    invoicesPage.resetPage();
  }, [appliedInvoiceFilters, invoicesPage.resetPage]);

  const rooms = roomsPage.items.map(normalizeRoom);
  const users = usersPage.items;
  const invoices = invoicesPage.items;

  const activePage =
    tab === 'rooms'
      ? roomsPage
      : tab === 'users'
        ? usersPage
        : invoicesPage;

  const loading = activePage.loading;
  const error = dashboardError || activePage.error;

  const loadDashboard = useCallback(async () => {
    try {
      const result = await api.get('/admin/dashboard');

      setDashboard(unwrapData(result) || {});
      setDashboardError('');
    } catch (requestError) {
      setDashboardError(
        requestError.message || 'Không thể tải thống kê quản trị.',
      );
    }
  }, [api]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const refreshAll = () => {
    void loadDashboard();
    roomsPage.refresh();
    usersPage.refresh();
    invoicesPage.refresh();
  };

  const updateFilters = (setter, key, value) => {
    setter((current) => ({
      ...current,
      [key]: value,
    }));
  };

  const clearFilters = (setter, initial) => setter(initial);

  const openDetail = async (type, item) => {
    setDetail({
      type,
      data: item,
      loading: true,
      error: '',
    });

    const endpoint =
      type === 'room'
        ? `/admin/rooms/${item.id}`
        : type === 'user'
          ? `/admin/users/${item.id}`
          : `/admin/invoices/${item.id}`;

    try {
      const result = await api.get(endpoint);

      setDetail({
        type,
        data: unwrapData(result) || item,
        loading: false,
        error: '',
      });
    } catch (requestError) {
      setDetail({
        type,
        data: item,
        loading: false,
        error: requestError.message || 'Không thể tải chi tiết.',
      });
    }
  };

  const askRoomAction = (room, action) => {
    setModerationNote('');
    setDialogError('');
    setConfirm({
      type: 'room',
      item: room,
      action,
    });
  };

  const askUserAction = (item) => {
    setDialogError('');

    setConfirm({
      type: 'user',
      item,
      action: item.account_status === 'locked' ? 'unlock' : 'lock',
    });
  };

  const submitAction = async () => {
    if (!confirm) return;

    if (
      confirm.type === 'room' &&
      confirm.action === 'reject' &&
      moderationNote.trim().length < 5
    ) {
      setDialogError('Lý do từ chối cần ít nhất 5 ký tự.');
      return;
    }

    const { type, item, action } = confirm;
    const key = `${type}-${item.id}`;

    setBusyKey(key);
    setDialogError('');

    try {
      if (type === 'room') {
        await api.patch(
          `/admin/rooms/${item.id}/${action}`,
          action === 'reject'
            ? { note: moderationNote.trim() }
            : {},
        );

        const messages = {
          approve: 'Đã duyệt tin đăng.',
          reject: 'Đã từ chối tin đăng.',
          hide: 'Đã ẩn tin đăng.',
          restore: 'Đã hiển thị lại tin đăng.',
        };

        notify(
          messages[action] || 'Đã cập nhật tin đăng.',
          'success',
        );

        roomsPage.refresh();
      } else {
        await api.patch(
          `/admin/users/${item.id}/${action}`,
          {},
        );

        notify(
          action === 'lock'
            ? 'Đã khóa tài khoản.'
            : 'Đã mở khóa tài khoản.',
          'success',
        );

        usersPage.refresh();
      }

      setConfirm(null);
      void loadDashboard();

      if (
        detail &&
        String(detail.data?.id) === String(item.id) &&
        detail.type === type
      ) {
        setDetail(null);
      }
    } catch (requestError) {
      setDialogError(
        requestError.message || 'Không thể thực hiện thao tác.',
      );
    } finally {
      setBusyKey('');
    }
  };

  const anyRoomFilter = Object.entries(roomFilters).some(
    ([key, value]) => value && value !== ROOM_FILTERS[key],
  );

  const anyUserFilter = Object.entries(userFilters).some(
    ([key, value]) => value && value !== USER_FILTERS[key],
  );

  const anyInvoiceFilter = Object.entries(invoiceFilters).some(
    ([key, value]) => value && value !== INVOICE_FILTERS[key],
  );

  return (
    <main className="container admin-page">
      <header className="admin-heading">
        <div>
          <span className="section-kicker">KHU VỰC QUẢN TRỊ</span>
          <h1>Quản trị hệ thống</h1>
          <p>
            Xin chào {user?.full_name || 'Quản trị viên'}.
            Quản lý tin đăng, tài khoản và thanh toán trên Trọ An.
          </p>
        </div>

        <button
          className="admin-refresh-button"
          type="button"
          onClick={refreshAll}
          disabled={loading}
        >
          <span aria-hidden="true">↻</span> Làm mới dữ liệu
        </button>
      </header>

      <section className="admin-stats" aria-label="Thống kê nhanh">
        <article className="admin-stat-card">
          <span className="admin-stat-icon">⌂</span>
          <div>
            <small>TỔNG TIN ĐĂNG</small>
            <b>{Number(dashboard.rooms || 0).toLocaleString('vi-VN')}</b>
            <span>Toàn bộ tin trên hệ thống</span>
          </div>
        </article>

        <article className="admin-stat-card">
          <span className="admin-stat-icon admin-stat-warning">◷</span>
          <div>
            <small>CHỜ DUYỆT</small>
            <b>{Number(dashboard.pending_rooms || 0).toLocaleString('vi-VN')}</b>
            <span>Tin cần kiểm duyệt</span>
          </div>
        </article>

        <article className="admin-stat-card">
          <span className="admin-stat-icon">♙</span>
          <div>
            <small>TÀI KHOẢN</small>
            <b>{Number(dashboard.users || 0).toLocaleString('vi-VN')}</b>
            <span>Người dùng đã đăng ký</span>
          </div>
        </article>

        <article className="admin-stat-card">
          <span className="admin-stat-icon admin-stat-warning">▤</span>
          <div>
            <small>HÓA ĐƠN CHỜ</small>
            <b>
              {Number(dashboard.pending_invoices || 0).toLocaleString('vi-VN')}
            </b>
            <span>Đang chờ thanh toán</span>
          </div>
        </article>
      </section>

      <section className="admin-workspace">
        <nav className="admin-tabs" aria-label="Các khu vực quản trị">
          <button
            type="button"
            className={tab === 'rooms' ? 'active' : ''}
            onClick={() => setTab('rooms')}
          >
            <span className="admin-tab-icon">⌂</span>
            Tin đăng
            <b>{Number(dashboard.pending_rooms || 0)}</b>
          </button>

          <button
            type="button"
            className={tab === 'users' ? 'active' : ''}
            onClick={() => setTab('users')}
          >
            <span className="admin-tab-icon">♙</span>
            Người dùng
          </button>

          <button
            type="button"
            className={tab === 'invoices' ? 'active' : ''}
            onClick={() => setTab('invoices')}
          >
            <span className="admin-tab-icon">▤</span>
            Hóa đơn & giao dịch
            <b>{Number(dashboard.pending_invoices || 0)}</b>
          </button>
        </nav>

        <section className="admin-content">
          {error && (
            <div className="inline-error admin-error">
              {error}
            </div>
          )}

          {tab === 'rooms' && (
            <>
              <div className="admin-section-heading">
                <div>
                  <h2>Quản lý tin đăng</h2>
                  <p>
                    Tìm kiếm, kiểm duyệt và cập nhật trạng thái tin phòng.
                  </p>
                </div>

                <span className="admin-result-count">
                  {(roomsPage.pagination?.total || 0).toLocaleString('vi-VN')} tin đăng
                </span>
              </div>

              <FilterChips
                value={roomFilters.status}
                onChange={(value) =>
                  updateFilters(setRoomFilters, 'status', value)
                }
                options={[
                  { value: '', label: 'Tất cả' },
                  { value: 'pending', label: 'Chờ duyệt' },
                  { value: 'approved', label: 'Đã duyệt' },
                  { value: 'rejected', label: 'Từ chối' },
                  { value: 'hidden', label: 'Đã ẩn' },
                ]}
              />

              <div className="admin-filter-panel">
                <div className="admin-filter-main">
                  <FilterField label="Tìm kiếm tin đăng">
                    <input
                      className="admin-input"
                      value={roomFilters.keyword}
                      onChange={(event) =>
                        updateFilters(
                          setRoomFilters,
                          'keyword',
                          event.target.value,
                        )
                      }
                      placeholder="Tên phòng, chủ trọ, số điện thoại, địa chỉ..."
                    />
                  </FilterField>

                  <FilterField label="Tình trạng phòng">
                    <select
                      className="admin-input"
                      value={roomFilters.booking_status}
                      onChange={(event) =>
                        updateFilters(
                          setRoomFilters,
                          'booking_status',
                          event.target.value,
                        )
                      }
                    >
                      <option value="">Tất cả tình trạng</option>
                      <option value="available">Còn trống</option>
                      <option value="reserved">Đang giữ chỗ</option>
                      <option value="rented">Đã cho thuê</option>
                    </select>
                  </FilterField>
                </div>

                <details className="admin-advanced-filter">
                  <summary>Bộ lọc nâng cao</summary>

                  <div className="admin-filter-grid">
                    <FilterField label="Tỉnh / thành phố">
                      <input
                        className="admin-input"
                        value={roomFilters.province}
                        onChange={(event) =>
                          updateFilters(
                            setRoomFilters,
                            'province',
                            event.target.value,
                          )
                        }
                        placeholder="Nhập tên tỉnh/thành"
                      />
                    </FilterField>

                    <FilterField label="Sắp xếp">
                      <select
                        className="admin-input"
                        value={roomFilters.sort}
                        onChange={(event) =>
                          updateFilters(
                            setRoomFilters,
                            'sort',
                            event.target.value,
                          )
                        }
                      >
                        <option value="newest">Mới đăng trước</option>
                        <option value="oldest">Cũ nhất trước</option>
                        <option value="price_asc">Giá tăng dần</option>
                        <option value="price_desc">Giá giảm dần</option>
                      </select>
                    </FilterField>

                    <FilterField label="Đăng từ ngày">
                      <input
                        className="admin-input"
                        type="date"
                        value={roomFilters.from}
                        onChange={(event) =>
                          updateFilters(
                            setRoomFilters,
                            'from',
                            event.target.value,
                          )
                        }
                      />
                    </FilterField>

                    <FilterField label="Đến ngày">
                      <input
                        className="admin-input"
                        type="date"
                        value={roomFilters.to}
                        onChange={(event) =>
                          updateFilters(
                            setRoomFilters,
                            'to',
                            event.target.value,
                          )
                        }
                      />
                    </FilterField>
                  </div>
                </details>

                <div className="admin-filter-footer">
                  <span>Kết quả được lọc trực tiếp trên máy chủ.</span>

                  <button
                    type="button"
                    className="admin-clear-filter"
                    disabled={!anyRoomFilter}
                    onClick={() =>
                      clearFilters(setRoomFilters, ROOM_FILTERS)
                    }
                  >
                    Xóa bộ lọc
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="loading-panel">
                  <span className="spinner" /> Đang tải danh sách tin đăng...
                </div>
              ) : rooms.length ? (
                <>
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Tin đăng</th>
                          <th>Chủ trọ</th>
                          <th>Giá thuê</th>
                          <th>Trạng thái</th>
                          <th>Ngày đăng</th>
                          <th>Thao tác</th>
                        </tr>
                      </thead>

                      <tbody>
                        {rooms.map((room) => (
                          <tr key={room.id}>
                            <td>
                              <div className="admin-room-cell">
                                <div className="admin-room-thumb">
                                  {room.cover_image ? (
                                    <img src={room.cover_image} alt="" />
                                  ) : (
                                    <span>⌂</span>
                                  )}
                                </div>

                                <div>
                                  <b>{room.title}</b>
                                  <small>
                                    {[
                                      room.commune_name,
                                      room.province_name,
                                    ].filter(Boolean).join(', ') ||
                                      room.address_detail ||
                                      'Chưa có địa chỉ'}
                                  </small>
                                  <small>Mã tin: #{room.id}</small>
                                </div>
                              </div>
                            </td>

                            <td>
                              <b>{room.owner_name || '—'}</b>
                              <small>{room.owner_phone || '—'}</small>
                              {room.owner_account_status === 'locked' && (
                                <small>
                                  <StatusPill value="locked" kind="user" />
                                </small>
                              )}
                            </td>

                            <td>
                              <strong className="admin-price">
                                {money(room.price)}
                              </strong>
                              <small>
                                {room.area ? `${room.area} m²` : '—'}
                              </small>
                            </td>

                            <td>
                              <StatusPill value={room.status} />
                              <small className="admin-sub-status">
                                <StatusPill
                                  value={room.booking_status}
                                  kind="booking"
                                  paymentStatus={room.reservation_payment_status}
                                />
                              </small>
                            </td>

                            <td>{dateText(room.created_at)}</td>

                            <td>
                              <div className="admin-row-actions">
                                <button
                                  type="button"
                                  className="admin-action-button"
                                  onClick={() => openDetail('room', room)}
                                >
                                  Chi tiết
                                </button>

                                {(room.status === 'pending' ||
                                  room.status === 'rejected') && (
                                  <button
                                    type="button"
                                    className="admin-action-button admin-action-success"
                                    disabled={busyKey === `room-${room.id}`}
                                    onClick={() => askRoomAction(room, 'approve')}
                                  >
                                    Duyệt
                                  </button>
                                )}

                                {room.status === 'pending' && (
                                  <button
                                    type="button"
                                    className="admin-action-button admin-action-danger"
                                    disabled={busyKey === `room-${room.id}`}
                                    onClick={() => askRoomAction(room, 'reject')}
                                  >
                                    Từ chối
                                  </button>
                                )}

                                {room.status === 'approved' && (
                                  <button
                                    type="button"
                                    className="admin-action-button admin-action-muted"
                                    disabled={busyKey === `room-${room.id}`}
                                    onClick={() => askRoomAction(room, 'hide')}
                                  >
                                    Ẩn tin
                                  </button>
                                )}

                                {room.status === 'hidden' && (
                                  <button
                                    type="button"
                                    className="admin-action-button admin-action-success"
                                    disabled={busyKey === `room-${room.id}`}
                                    onClick={() => askRoomAction(room, 'restore')}
                                  >
                                    Hiển thị
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <Pagination
                    pagination={roomsPage.pagination}
                    onPageChange={roomsPage.changePage}
                  />
                </>
              ) : (
                <EmptyState
                  title="Không tìm thấy tin đăng"
                  description="Thử thay đổi từ khóa hoặc bộ lọc để xem thêm kết quả."
                />
              )}
            </>
          )}

          {tab === 'users' && (
            <>
              <div className="admin-section-heading">
                <div>
                  <h2>Quản lý người dùng</h2>
                  <p>
                    Tra cứu tài khoản, kiểm tra hoạt động và quản lý trạng thái.
                  </p>
                </div>

                <span className="admin-result-count">
                  {(usersPage.pagination?.total || 0).toLocaleString('vi-VN')} tài khoản
                </span>
              </div>

              <FilterChips
                value={userFilters.account_status}
                onChange={(value) =>
                  updateFilters(setUserFilters, 'account_status', value)
                }
                options={[
                  { value: '', label: 'Tất cả' },
                  { value: 'active', label: 'Đang hoạt động' },
                  { value: 'locked', label: 'Đã khóa' },
                ]}
              />

              <div className="admin-filter-panel">
                <div className="admin-filter-main">
                  <FilterField label="Tìm kiếm người dùng">
                    <input
                      className="admin-input"
                      value={userFilters.keyword}
                      onChange={(event) =>
                        updateFilters(
                          setUserFilters,
                          'keyword',
                          event.target.value,
                        )
                      }
                      placeholder="Họ tên, email hoặc số điện thoại..."
                    />
                  </FilterField>

                  <FilterField label="Vai trò">
                    <select
                      className="admin-input"
                      value={userFilters.role}
                      onChange={(event) =>
                        updateFilters(
                          setUserFilters,
                          'role',
                          event.target.value,
                        )
                      }
                    >
                      <option value="">Tất cả vai trò</option>
                      <option value="user">Thành viên</option>
                      <option value="admin">Quản trị viên</option>
                    </select>
                  </FilterField>
                </div>

                <details className="admin-advanced-filter">
                  <summary>Bộ lọc nâng cao</summary>

                  <div className="admin-filter-grid admin-filter-grid-date">
                    <FilterField label="Tham gia từ ngày">
                      <input
                        className="admin-input"
                        type="date"
                        value={userFilters.from}
                        onChange={(event) =>
                          updateFilters(
                            setUserFilters,
                            'from',
                            event.target.value,
                          )
                        }
                      />
                    </FilterField>

                    <FilterField label="Đến ngày">
                      <input
                        className="admin-input"
                        type="date"
                        value={userFilters.to}
                        onChange={(event) =>
                          updateFilters(
                            setUserFilters,
                            'to',
                            event.target.value,
                          )
                        }
                      />
                    </FilterField>
                  </div>
                </details>

                <div className="admin-filter-footer">
                  <span>Tài khoản Admin được bảo vệ khỏi thao tác khóa.</span>

                  <button
                    type="button"
                    className="admin-clear-filter"
                    disabled={!anyUserFilter}
                    onClick={() =>
                      clearFilters(setUserFilters, USER_FILTERS)
                    }
                  >
                    Xóa bộ lọc
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="loading-panel">
                  <span className="spinner" /> Đang tải danh sách người dùng...
                </div>
              ) : users.length ? (
                <>
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Người dùng</th>
                          <th>Liên hệ</th>
                          <th>Vai trò</th>
                          <th>Hoạt động</th>
                          <th>Trạng thái</th>
                          <th>Thao tác</th>
                        </tr>
                      </thead>

                      <tbody>
                        {users.map((item) => {
                          const locked = item.account_status === 'locked';

                          return (
                            <tr key={item.id}>
                              <td>
                                <div className="admin-user-cell">
                                  <span className="admin-avatar">
                                    {(item.full_name || 'U')
                                      .trim()
                                      .split(/\s+/)
                                      .slice(-1)[0]
                                      .slice(0, 1)
                                      .toUpperCase()}
                                  </span>

                                  <div>
                                    <b>{item.full_name || 'Chưa cập nhật'}</b>
                                    <small>Mã tài khoản: #{item.id}</small>
                                  </div>
                                </div>
                              </td>

                              <td>
                                <b>{item.email || '—'}</b>
                                <small>
                                  {item.phone || 'Chưa có số điện thoại'}
                                </small>
                              </td>

                              <td>
                                {item.role === 'admin'
                                  ? 'Quản trị viên'
                                  : 'Thành viên'}
                              </td>

                              <td>
                                <b>{Number(item.room_count || 0)} tin đăng</b>
                                <small>
                                  {Number(item.invoice_count || 0)} hóa đơn liên quan
                                </small>
                              </td>

                              <td>
                                <StatusPill
                                  value={locked ? 'locked' : 'active'}
                                  kind="user"
                                />
                              </td>

                              <td>
                                <div className="admin-row-actions">
                                  <button
                                    type="button"
                                    className="admin-action-button"
                                    onClick={() => openDetail('user', item)}
                                  >
                                    Chi tiết
                                  </button>

                                  {item.role !== 'admin' && (
                                    <button
                                      type="button"
                                      className={`admin-action-button ${
                                        locked
                                          ? 'admin-action-success'
                                          : 'admin-action-danger'
                                      }`}
                                      disabled={busyKey === `user-${item.id}`}
                                      onClick={() => askUserAction(item)}
                                    >
                                      {locked ? 'Mở khóa' : 'Khóa'}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <Pagination
                    pagination={usersPage.pagination}
                    onPageChange={usersPage.changePage}
                  />
                </>
              ) : (
                <EmptyState
                  title="Không tìm thấy tài khoản"
                  description="Thử tìm bằng email, số điện thoại hoặc thay đổi bộ lọc."
                />
              )}
            </>
          )}

          {tab === 'invoices' && (
            <>
              <div className="admin-section-heading">
                <div>
                  <h2>Hóa đơn và giao dịch</h2>
                  <p>
                    Theo dõi tiền đặt cọc và đối chiếu giao dịch VNPay hoặc chuyển khoản QR.
                  </p>
                </div>

                <span className="admin-result-count">
                  {(invoicesPage.pagination?.total || 0).toLocaleString('vi-VN')} hóa đơn
                </span>
              </div>

              <FilterChips
                value={invoiceFilters.status}
                onChange={(value) =>
                  updateFilters(setInvoiceFilters, 'status', value)
                }
                options={[
                  { value: '', label: 'Tất cả' },
                  { value: 'pending', label: 'Chờ thanh toán' },
                  { value: 'paid', label: 'Đã thanh toán' },
                  { value: 'expired', label: 'Hết hạn' },
                  { value: 'cancelled', label: 'Đã hủy' },
                  { value: 'refund_pending', label: 'Cần đối soát' },
                ]}
              />

              <div className="admin-filter-panel">
                <div className="admin-filter-main">
                  <FilterField label="Tìm kiếm hóa đơn">
                    <input
                      className="admin-input"
                      value={invoiceFilters.keyword}
                      onChange={(event) =>
                        updateFilters(
                          setInvoiceFilters,
                          'keyword',
                          event.target.value,
                        )
                      }
                      placeholder="Mã hóa đơn, phòng, người thuê, chủ trọ..."
                    />
                  </FilterField>

                  <FilterField label="Trạng thái giao dịch">
                    <select
                      className="admin-input"
                      value={invoiceFilters.transaction_status}
                      onChange={(event) =>
                        updateFilters(
                          setInvoiceFilters,
                          'transaction_status',
                          event.target.value,
                        )
                      }
                    >
                      <option value="">Tất cả giao dịch</option>
                      <option value="not_started">Chưa thanh toán</option>
                      <option value="pending">Đang xử lý</option>
                      <option value="success">Thành công</option>
                      <option value="failed">Thất bại</option>
                      <option value="cancelled">Đã hủy</option>
                    </select>
                  </FilterField>
                </div>

                <details className="admin-advanced-filter">
                  <summary>Bộ lọc nâng cao</summary>

                  <div className="admin-filter-grid">
                    <FilterField label="Từ ngày tạo">
                      <input
                        className="admin-input"
                        type="date"
                        value={invoiceFilters.from}
                        onChange={(event) =>
                          updateFilters(
                            setInvoiceFilters,
                            'from',
                            event.target.value,
                          )
                        }
                      />
                    </FilterField>

                    <FilterField label="Đến ngày">
                      <input
                        className="admin-input"
                        type="date"
                        value={invoiceFilters.to}
                        onChange={(event) =>
                          updateFilters(
                            setInvoiceFilters,
                            'to',
                            event.target.value,
                          )
                        }
                      />
                    </FilterField>

                    <FilterField label="Sắp xếp">
                      <select
                        className="admin-input"
                        value={invoiceFilters.sort}
                        onChange={(event) =>
                          updateFilters(
                            setInvoiceFilters,
                            'sort',
                            event.target.value,
                          )
                        }
                      >
                        <option value="newest">Mới nhất</option>
                        <option value="oldest">Cũ nhất</option>
                        <option value="amount_desc">Số tiền cao nhất</option>
                        <option value="amount_asc">Số tiền thấp nhất</option>
                      </select>
                    </FilterField>
                  </div>
                </details>

                <div className="admin-filter-footer">
                  <span>
                    Trạng thái hóa đơn và giao dịch được hiển thị riêng biệt.
                  </span>

                  <button
                    type="button"
                    className="admin-clear-filter"
                    disabled={!anyInvoiceFilter}
                    onClick={() =>
                      clearFilters(setInvoiceFilters, INVOICE_FILTERS)
                    }
                  >
                    Xóa bộ lọc
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="loading-panel">
                  <span className="spinner" /> Đang tải hóa đơn...
                </div>
              ) : invoices.length ? (
                <>
                  <div className="admin-table-wrap">
                    <table className="admin-table admin-invoice-table">
                      <thead>
                        <tr>
                          <th>Hóa đơn / Phòng</th>
                          <th>Người đặt cọc</th>
                          <th>Chủ trọ</th>
                          <th>Số tiền</th>
                          <th>Trạng thái</th>
                          <th>Ngày tạo</th>
                          <th>Thao tác</th>
                        </tr>
                      </thead>

                      <tbody>
                        {invoices.map((invoice) => (
                          <tr key={invoice.id}>
                            <td>
                              <b>{invoice.invoice_code}</b>
                              <small>
                                {invoice.room_title || `Phòng #${invoice.room_id}`}
                              </small>
                            </td>

                            <td>
                              <b>{invoice.tenant_name || '—'}</b>
                              <small>{invoice.tenant_phone || '—'}</small>
                            </td>

                            <td>
                              <b>{invoice.owner_name || '—'}</b>
                              <small>{invoice.owner_phone || '—'}</small>
                            </td>

                            <td>
                              <strong className="admin-price">
                                {fullMoney(invoice.amount)}
                              </strong>
                            </td>

                            <td>
                              <StatusPill value={invoice.status} kind="invoice" />
                              <small className="admin-sub-status">
                                <StatusPill
                                  value={invoice.transaction_status}
                                  kind="transaction"
                                />
                              </small>
                            </td>

                            <td>{dateText(invoice.created_at)}</td>

                            <td>
                              <button
                                type="button"
                                className="admin-action-button"
                                onClick={() => openDetail('invoice', invoice)}
                              >
                                Chi tiết
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <Pagination
                    pagination={invoicesPage.pagination}
                    onPageChange={invoicesPage.changePage}
                  />
                </>
              ) : (
                <EmptyState
                  title="Không tìm thấy hóa đơn"
                  description="Thử thay đổi trạng thái, thời gian hoặc từ khóa tìm kiếm."
                />
              )}
            </>
          )}
        </section>
      </section>

      {confirm && (
        <div
          className="admin-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busyKey) {
              setConfirm(null);
            }
          }}
        >
          <section
            className="admin-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-confirm-title"
          >
            <div className="admin-modal-heading">
              <div>
                <span className="section-kicker">XÁC NHẬN THAO TÁC</span>
                <h2 id="admin-confirm-title">
                  {confirm.type === 'room'
                    ? ({
                        approve: 'Duyệt tin đăng',
                        reject: 'Từ chối tin đăng',
                        hide: 'Ẩn tin đăng',
                        restore: 'Hiển thị lại tin đăng',
                      }[confirm.action])
                    : confirm.action === 'lock'
                      ? 'Khóa tài khoản'
                      : 'Mở khóa tài khoản'}
                </h2>
              </div>

              <button
                type="button"
                className="admin-modal-close"
                disabled={Boolean(busyKey)}
                onClick={() => setConfirm(null)}
              >
                ×
              </button>
            </div>

            <p className="admin-confirm-copy">
              {confirm.type === 'room'
                ? `Bạn đang thực hiện thao tác với tin “${confirm.item.title}”. Hãy kiểm tra kỹ trước khi xác nhận.`
                : `Bạn có chắc muốn ${
                    confirm.action === 'lock' ? 'khóa' : 'mở khóa'
                  } tài khoản ${
                    confirm.item.full_name || confirm.item.email
                  }?`}
            </p>

            {confirm.type === 'room' && confirm.action === 'reject' && (
              <label className="admin-filter-field admin-note-field">
                <span>Lý do từ chối <b>*</b></span>
                <textarea
                  className="admin-input"
                  rows="4"
                  maxLength={500}
                  value={moderationNote}
                  onChange={(event) => setModerationNote(event.target.value)}
                  placeholder="Nêu rõ nội dung cần chủ trọ chỉnh sửa..."
                />
              </label>
            )}

            {dialogError && (
              <div className="inline-error">{dialogError}</div>
            )}

            <div className="admin-modal-actions">
              <button
                type="button"
                className="admin-modal-secondary"
                disabled={Boolean(busyKey)}
                onClick={() => setConfirm(null)}
              >
                Hủy
              </button>

              <button
                type="button"
                className="admin-modal-primary"
                disabled={Boolean(busyKey)}
                onClick={submitAction}
              >
                {busyKey ? 'Đang xử lý...' : 'Xác nhận'}
              </button>
            </div>
          </section>
        </div>
      )}

      {detail && (
        <div
          className="admin-drawer-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setDetail(null);
            }
          }}
        >
          <aside
            className="admin-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Chi tiết dữ liệu"
          >
            <div className="admin-drawer-header">
              <div>
                <span className="section-kicker">CHI TIẾT QUẢN TRỊ</span>
                <h2>
                  {detail.type === 'room'
                    ? 'Thông tin tin đăng'
                    : detail.type === 'user'
                      ? 'Thông tin tài khoản'
                      : 'Chi tiết hóa đơn'}
                </h2>
              </div>

              <button
                type="button"
                className="admin-modal-close"
                onClick={() => setDetail(null)}
              >
                ×
              </button>
            </div>

            {detail.loading && (
              <div className="loading-panel">
                <span className="spinner" /> Đang tải chi tiết...
              </div>
            )}

            {detail.error && (
              <div className="inline-error">
                {detail.error} Đang hiển thị thông tin có sẵn trong danh sách.
              </div>
            )}

            {!detail.loading && detail.type === 'room' && (
              <RoomDetailPanel room={normalizeRoom(detail.data)} />
            )}

            {!detail.loading && detail.type === 'user' && (
              <UserDetailPanel item={detail.data} />
            )}

            {!detail.loading && detail.type === 'invoice' && (
              <InvoiceDetailPanel invoice={detail.data} />
            )}
          </aside>
        </div>
      )}
    </main>
  );
}

function DetailRow({ label, value }) {
  return (
    <div className="admin-detail-row">
      <span>{label}</span>
      <b>{value || '—'}</b>
    </div>
  );
}

function RoomDetailPanel({ room }) {
  return (
    <div className="admin-detail-content">
      {room.cover_image && (
        <img
          className="admin-detail-cover"
          src={room.cover_image}
          alt="Ảnh phòng trọ"
        />
      )}

      <h3>{room.title}</h3>

      <div className="admin-detail-badges">
        <StatusPill value={room.status} />
        <StatusPill
          value={room.booking_status}
          kind="booking"
          paymentStatus={room.reservation_payment_status}
        />
      </div>

      <div className="admin-detail-grid">
        <DetailRow
          label="Giá thuê"
          value={`${money(room.price)} / tháng`}
        />

        <DetailRow
          label="Diện tích"
          value={room.area ? `${room.area} m²` : '—'}
        />

        <DetailRow
          label="Tiền đặt cọc"
          value={
            room.deposit == null
              ? 'Chưa thiết lập'
              : fullMoney(room.deposit)
          }
        />

        <DetailRow
          label="Ngày đăng"
          value={formatDateTime(room.created_at)}
        />

        <DetailRow
          label="Chủ trọ"
          value={room.owner_name}
        />

        <DetailRow
          label="Điện thoại"
          value={room.owner_phone}
        />

        <DetailRow
          label="Email chủ trọ"
          value={room.owner_email}
        />

        <DetailRow
          label="Trạng thái tài khoản chủ trọ"
          value={
            room.owner_account_status === 'locked'
              ? 'Đã khóa'
              : room.owner_account_status === 'active'
                ? 'Hoạt động'
                : 'Không rõ'
          }
        />

        <DetailRow
          label="Địa chỉ"
          value={[
            room.address_detail,
            room.commune_name,
            room.province_name,
          ].filter(Boolean).join(', ')}
        />

        <DetailRow
          label="Kiểm duyệt lần cuối"
          value={formatDateTime(room.moderated_at)}
        />
      </div>

      <div className="admin-detail-section">
        <b>Mô tả tin đăng</b>
        <p>{room.description || 'Chưa có mô tả.'}</p>
      </div>

      {room.moderation_note && (
        <div className="admin-detail-section">
          <b>Ghi chú kiểm duyệt</b>
          <p>{room.moderation_note}</p>
        </div>
      )}

      {Array.isArray(room.images) && room.images.length > 0 && (
        <div className="admin-detail-section">
          <b>Hình ảnh ({room.images.length})</b>

          <div className="admin-detail-gallery">
            {room.images.map((image, index) => (
              <img
                key={image.id || image.image_url || index}
                src={image.image_url || image}
                alt={`Ảnh phòng ${index + 1}`}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function UserDetailPanel({ item }) {
  return (
    <div className="admin-detail-content">
      <div className="admin-detail-user">
        <span className="admin-avatar admin-avatar-large">
          {(item.full_name || 'U')
            .trim()
            .split(/\s+/)
            .slice(-1)[0]
            .slice(0, 1)
            .toUpperCase()}
        </span>

        <div>
          <h3>{item.full_name || 'Chưa cập nhật'}</h3>
          <p>
            {item.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}
          </p>
        </div>
      </div>

      <div className="admin-detail-badges">
        <StatusPill
          value={
            item.account_status === 'locked'
              ? 'locked'
              : 'active'
          }
          kind="user"
        />
      </div>

      <div className="admin-detail-grid">
        <DetailRow label="Email" value={item.email} />
        <DetailRow label="Số điện thoại" value={item.phone} />
        <DetailRow
          label="Ngày tham gia"
          value={formatDateTime(item.created_at)}
        />
        <DetailRow
          label="Cập nhật gần nhất"
          value={formatDateTime(item.updated_at)}
        />
        <DetailRow
          label="Tin đăng đang quản lý"
          value={`${Number(item.room_count || 0)} tin`}
        />
        <DetailRow
          label="Hóa đơn liên quan"
          value={`${Number(item.invoice_count || 0)} hóa đơn`}
        />
        <DetailRow
          label="Zalo"
          value={item.zalo_link ? 'Đã thiết lập' : 'Chưa thiết lập'}
        />
      </div>
    </div>
  );
}

function InvoiceDetailPanel({ invoice }) {
  const transactions = Array.isArray(invoice.transactions)
    ? invoice.transactions
    : [];

  return (
    <div className="admin-detail-content">
      <div className="admin-invoice-code">
        <span>MÃ HÓA ĐƠN</span>
        <b>{invoice.invoice_code}</b>
        <strong>{fullMoney(invoice.amount)}</strong>
      </div>

      <div className="admin-detail-badges">
        <StatusPill value={invoice.status} kind="invoice" />
        <StatusPill
          value={transactions[0]?.status || invoice.transaction_status}
          kind="transaction"
        />
      </div>

      <div className="admin-detail-section">
        <b>Thông tin đặt cọc</b>

        <div className="admin-detail-grid">
          <DetailRow label="Phòng trọ" value={invoice.room_title} />

          <DetailRow
            label="Người đặt cọc"
            value={`${invoice.tenant_name || '—'} · ${invoice.tenant_phone || '—'}`}
          />

          <DetailRow
            label="Chủ trọ"
            value={`${invoice.owner_name || '—'} · ${invoice.owner_phone || '—'}`}
          />

          <DetailRow
            label="Địa chỉ"
            value={[
              invoice.address_detail,
              invoice.commune_name,
              invoice.province_name,
            ].filter(Boolean).join(', ')}
          />

          <DetailRow
            label="Ngày tạo"
            value={formatDateTime(invoice.created_at)}
          />

          <DetailRow
            label="Hạn thanh toán"
            value={formatDateTime(invoice.expires_at)}
          />

          <DetailRow
            label="Thời điểm thanh toán"
            value={formatDateTime(invoice.paid_at)}
          />
        </div>
      </div>

      <div className="admin-detail-section">
        <b>Lịch sử giao dịch ({transactions.length})</b>

        {transactions.length ? (
          transactions.map((transaction) => (
            <div className="admin-transaction-card" key={transaction.id}>
              <div className="admin-transaction-head">
                <b>
                  {String(transaction.provider || 'gateway').toUpperCase()}
                  {' · '}
                  {transaction.order_code || `#${transaction.id}`}
                </b>

                <StatusPill
                  value={transaction.status}
                  kind="transaction"
                />
              </div>

              <DetailRow
                label="Mã giao dịch cổng thanh toán"
                value={transaction.provider_transaction_code}
              />

              <DetailRow
                label="Số tiền"
                value={fullMoney(transaction.amount)}
              />

              <DetailRow
                label="Hoàn tất lúc"
                value={formatDateTime(transaction.completed_at)}
              />

              {transaction.provider_response?.vnp_ResultMessage && (
                <p className="admin-transaction-message">
                  {transaction.provider_response.vnp_ResultMessage}
                </p>
              )}

              {transaction.provider_response?.vnp_ResponseCode && (
                <DetailRow
                  label="Mã phản hồi VNPay"
                  value={transaction.provider_response.vnp_ResponseCode}
                />
              )}

              {transaction.provider_response?.vnp_TransactionStatus && (
                <DetailRow
                  label="Mã trạng thái VNPay"
                  value={transaction.provider_response.vnp_TransactionStatus}
                />
              )}

              {transaction.provider === 'sepay' &&
                transaction.provider_response?.gateway && (
                  <DetailRow
                    label="Ngân hàng chuyển"
                    value={transaction.provider_response.gateway}
                  />
                )}

              {transaction.provider === 'sepay' &&
                transaction.provider_response?.accountNumber && (
                  <DetailRow
                    label="Tài khoản nhận"
                    value={transaction.provider_response.accountNumber}
                  />
                )}

              {transaction.provider === 'sepay' &&
                transaction.provider_response?.content && (
                  <DetailRow
                    label="Nội dung chuyển khoản"
                    value={transaction.provider_response.content}
                  />
                )}

              {transaction.provider === 'sepay' &&
                transaction.provider_response?.referenceCode && (
                  <DetailRow
                    label="Mã tham chiếu ngân hàng"
                    value={transaction.provider_response.referenceCode}
                  />
                )}
            </div>
          ))
        ) : (
          <p className="admin-no-transactions">
            Hóa đơn chưa phát sinh giao dịch thanh toán.
          </p>
        )}
      </div>

      {invoice.status === 'refund_pending' && (
        <div className="admin-reconcile-note">
          Hóa đơn đang cần đối soát. Admin cần kiểm tra biến động số dư
          hoặc thông tin giao dịch với nhà cung cấp trước khi xử lý ngoài hệ thống.
        </div>
      )}
    </div>
  );
}
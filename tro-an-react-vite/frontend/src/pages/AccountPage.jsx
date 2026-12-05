import { useCallback, useEffect, useState } from 'react'
import { normalizeRoom, unwrapData } from '../services/api.js'
import { dateText, money } from '../utils/format.js'
import Pagination from '../components/Pagination.jsx'
import useServerPagination from '../hooks/useServerPagination.js'

const TABS = [
  ['rooms', 'Tin đăng của tôi'],
  ['invoices', 'Đặt cọc & hóa đơn'],
  ['notifications', 'Thông báo'],
  ['favorites', 'Tin đã lưu'],
  ['profile', 'Thông tin tài khoản'],
]

export default function AccountPage({ user, api, navigate, notify, onUserUpdated, onLogout }) {
  const fetchRooms = useCallback(
    ({ page, limit }) => api.get(`/rooms/mine?page=${page}&limit=${limit}`),
    [api, user?.id],
  )
  const fetchFavorites = useCallback(
    ({ page, limit }) => api.get(`/favorites?page=${page}&limit=${limit}`),
    [api, user?.id],
  )
  const fetchInvoices = useCallback(
    ({ page, limit }) => api.get(`/invoices/mine?page=${page}&limit=${limit}`),
    [api, user?.id],
  )
  const fetchNotifications = useCallback(
    ({ page, limit }) => api.get(`/notifications?page=${page}&limit=${limit}`),
    [api, user?.id],
  )

  const roomsPage = useServerPagination({ fetchPage: fetchRooms, limit: 10 })
  const favoritesPage = useServerPagination({ fetchPage: fetchFavorites, limit: 8 })
  const invoicesPage = useServerPagination({ fetchPage: fetchInvoices, limit: 10 })
  const notificationsPage = useServerPagination({ fetchPage: fetchNotifications, limit: 10 })

  const rooms = roomsPage.items.map(normalizeRoom)
  const favorites = favoritesPage.items.map((item) => normalizeRoom(item.room ?? item))
  const invoices = invoicesPage.items
  const notifications = notificationsPage.items

  const [active, setActive] = useState('rooms')
  const [unreadCount, setUnreadCount] = useState(0)

  const [profile, setProfile] = useState({
    full_name: user.full_name,
    email: user.email,
    phone: user.phone,
  })
  const [password, setPassword] = useState({
    current_password: '',
    new_password: '',
  })

  const [busyId, setBusyId] = useState(null)

  useEffect(() => {
    setUnreadCount(Number(notificationsPage.data?.unread_count || 0))
  }, [notificationsPage.data])

  const loadAll = () => {
    roomsPage.refresh()
    favoritesPage.refresh()
    invoicesPage.refresh()
    notificationsPage.refresh()
  }

  const loading = active === 'rooms' ? roomsPage.loading
    : active === 'invoices' ? invoicesPage.loading
    : active === 'notifications' ? notificationsPage.loading
    : active === 'favorites' ? favoritesPage.loading
    : false
  const error = active === 'rooms' ? roomsPage.error
    : active === 'invoices' ? invoicesPage.error
    : active === 'notifications' ? notificationsPage.error
    : active === 'favorites' ? favoritesPage.error
    : ''


  const markNotificationRead = async (notification) => {
    if (notification.read_at) return
    try {
      await api.patch(`/notifications/${notification.id}/read`, {})
      notificationsPage.setItems((old) =>
        old.map((item) => item.id === notification.id
          ? { ...item, read_at: new Date().toISOString() }
          : item)
      )
      setUnreadCount((old) => Math.max(0, old - 1))
    } catch (requestError) {
      notify(requestError.message, 'error')
    }
  }

  const markAllNotificationsRead = async () => {
    try {
      await api.patch('/notifications/read-all', {})
      notificationsPage.setItems((old) => old.map((item) => ({
        ...item,
        read_at: item.read_at || new Date().toISOString(),
      })))
      setUnreadCount(0)
      notify('Đã đánh dấu tất cả thông báo là đã đọc.', 'success')
    } catch (requestError) {
      notify(requestError.message, 'error')
    }
  }

  const saveProfile = async (event) => {
    event.preventDefault()
    try {
      const result = await api.patch('/users/me', {
        full_name: profile.full_name.trim(),
        phone: profile.phone.trim(),
      })
      const updated = unwrapData(result) ?? { ...user, ...profile }
      onUserUpdated(updated)
      notify('Đã cập nhật thông tin tài khoản.', 'success')
    } catch (requestError) {
      notify(requestError.message, 'error')
    }
  }

  const changePassword = async (event) => {
    event.preventDefault()
    try {
      await api.patch('/users/me/password', {
        current_password: password.current_password,
        new_password: password.new_password,
      })
      setPassword({ current_password: '', new_password: '' })
      notify('Đã cập nhật mật khẩu.', 'success')
    } catch (requestError) {
      notify(requestError.message, 'error')
    }
  }

  const hideRoom = async (room) => {
    if (!window.confirm('Bạn muốn xóa tin đăng này?')) return
    try {
      await api.delete(`/rooms/${room.id}`)
      roomsPage.refresh()
      notify('Đã xóa tin đăng.', 'success')
    } catch (requestError) {
      notify(requestError.message, 'error')
    }
  }

  const renderRoomStatus = (status) => {
    if (status === 'pending' || status === 'cho_duyet') return 'Chờ duyệt'
    if (status === 'rejected' || status === 'tu_choi') return 'Bị từ chối'
    if (status === 'hidden' || status === 'da_an') return 'Đã ẩn'
    return 'Đang hiển thị'
  }

  return (
    <main className="container account-page">
      {/* Header */}
      <div className="account-heading">
        <div>
          <span className="section-kicker">KHÔNG GIAN CỦA BẠN</span>
          <h1>Xin chào, {user.full_name || 'bạn'}!</h1>
          <p>Quản lý tin đăng, hóa đơn đặt cọc và thông tin cá nhân.</p>
        </div>
        <button className="primary-submit narrow-button" onClick={() => navigate('/post-room')}>
          ＋ Đăng tin mới
        </button>
      </div>

      <div className="account-layout">
        {/* Sidebar Menu */}
        <aside className="account-menu">
          <div className="account-user-card">
            <span className="account-avatar">
              {(user.full_name || 'U').slice(0, 1).toUpperCase()}
            </span>
            <b>{user.full_name}</b>
            <small>{user.email}</small>
          </div>

          {TABS.map(([key, label]) => (
            <button
              key={key}
              className={active === key ? 'active' : ''}
              onClick={() => setActive(key)}
            >
              <span>
                {key === 'rooms'
                  ? '▤'
                  : key === 'invoices'
                  ? '▣'
                  : key === 'notifications'
                  ? '●'
                  : key === 'favorites'
                  ? '♡'
                  : '♙'}
              </span>
              {label}
              {key === 'notifications' && unreadCount > 0 && (
                <small className="notification-count">{unreadCount}</small>
              )}
              <b>›</b>
            </button>
          ))}

          <button className="account-logout" onClick={onLogout}>
            ↪ Đăng xuất
          </button>
        </aside>

        {/* Workspace Content */}
        <section className="account-workspace">
          {error && <div className="inline-error">{error}</div>}

          {loading ? (
            <div className="loading-panel">
              <span className="spinner" /> Đang tải dữ liệu...
            </div>
          ) : (
            <>
              {/* Tab: Tin đăng của tôi */}
              {active === 'rooms' && (
                <div className="account-section">
                  <div className="account-section-head">
                    <div>
                      <h2>Tin đăng của tôi</h2>
                      <p>Theo dõi trạng thái các phòng bạn đang cho thuê.</p>
                    </div>
                    <span className="count-pill">{roomsPage.pagination?.total ?? rooms.length} tin</span>
                  </div>

                  {rooms.length ? (
                    rooms.map((room) => (
                      <article className="manage-room-card" key={room.id}>
                        <div className="manage-room-image">
                          {room.cover_image ? <img src={room.cover_image} alt="" /> : '⌂'}
                        </div>
                        <div className="manage-room-info">
                          <b>{room.title}</b>
                          <span>
                            {room.commune_name}, {room.province_name}
                          </span>
                          <strong>{money(room.price)} / tháng</strong>
                          <small>Ngày đăng: {dateText(room.created_at)}</small>
                        </div>
                        <div className="manage-room-actions">
                          <span className={`status-label status-${room.status}`}>
                            {renderRoomStatus(room.status)}
                          </span>
                          <button onClick={() => navigate(`/rooms/${room.id}/edit`)}>
                            Chỉnh sửa
                          </button>
                          <button className="danger-text" onClick={() => hideRoom(room)}>
                            Xóa tin
                          </button>
                        </div>
                      </article>
                    ))
                  ) : (
                    <div className="empty-inline">
                      <span>▤</span>
                      <h3>Bạn chưa có tin đăng nào</h3>
                      <p>Đăng phòng đầu tiên để kết nối với người đang tìm chỗ ở.</p>
                      <button
                        className="primary-submit narrow-button"
                        onClick={() => navigate('/post-room')}
                      >
                        Đăng tin ngay
                      </button>
                    </div>
                  )}
                  <Pagination pagination={roomsPage.pagination} onPageChange={roomsPage.changePage} />
                </div>
              )}

              {/* Tab: Đặt cọc và hóa đơn */}
              {active === 'invoices' && (
                <div className="account-section">
                  <div className="account-section-head">
                    <div>
                      <h2>Đặt cọc & hóa đơn</h2>
                      <p>Theo dõi các hóa đơn đặt cọc bạn đã tạo hoặc nhận được.</p>
                    </div>
                    <span className="count-pill">{invoicesPage.pagination?.total ?? invoices.length} hóa đơn</span>
                  </div>
                  {invoices.length ? (
                    <div className="invoice-list">
                      {invoices.map((invoice) => {
                        const isTenant = String(invoice.tenant_id) === String(user.id)
                        const statusLabels = {
                          pending: 'Chờ thanh toán',
                          paid: 'Đã thanh toán',
                          expired: 'Đã hết hạn',
                          cancelled: 'Đã hủy',
                          refund_pending: 'Chờ đối soát',
                          refunded: 'Đã hoàn tiền',
                        }
                        return (
                          <article className="invoice-list-item" key={invoice.id}>
                            <div className="invoice-list-thumb">
                              {invoice.cover_image ? <img src={invoice.cover_image} alt="" /> : '⌂'}
                            </div>
                            <div className="invoice-list-info">
                              <b>{invoice.room_title}</b>
                              <span>{invoice.invoice_code}</span>
                              <small>{isTenant ? 'Bạn là người đặt cọc' : `Người thuê: ${invoice.tenant_name}`} · {dateText(invoice.created_at)}</small>
                            </div>
                            <div className="invoice-list-side">
                              <strong>{money(invoice.amount)}</strong>
                              <span className={`invoice-status invoice-status-${invoice.status}`}>{statusLabels[invoice.status] || invoice.status}</span>
                              <button type="button" onClick={() => navigate(`/payment/${invoice.id}`)}>Xem hóa đơn</button>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="empty-inline">
                      <span>▣</span>
                      <h3>Chưa có hóa đơn đặt cọc</h3>
                      <p>Khi bạn tạo yêu cầu đặt cọc hoặc có người đặt cọc phòng của bạn, hóa đơn sẽ xuất hiện tại đây.</p>
                      <button className="secondary-submit" onClick={() => navigate('/')}>Tìm phòng trọ</button>
                    </div>
                  )}
                  <Pagination pagination={invoicesPage.pagination} onPageChange={invoicesPage.changePage} />
                </div>
              )}

              {/* Tab: Thông báo */}
              {active === 'notifications' && (
                <div className="account-section">
                  <div className="account-section-head">
                    <div>
                      <h2>Thông báo</h2>
                      <p>Cập nhật về đặt cọc và trạng thái tin đăng của bạn.</p>
                    </div>
                    <div className="notification-actions">
                      <span className="count-pill">{unreadCount} chưa đọc</span>
                      <button
                        className="secondary-submit"
                        disabled={unreadCount === 0}
                        onClick={markAllNotificationsRead}
                      >
                        Đọc tất cả
                      </button>
                      <button className="secondary-submit" onClick={loadAll}>
                        ↻ Làm mới
                      </button>
                    </div>
                  </div>

                  {notifications.length ? (
                    <div className="notification-list">
                      {notifications.map((notification) => (
                        <article
                          key={notification.id}
                          className={`notification-item ${
                            notification.read_at ? '' : 'unread'
                          }`}
                        >
                          <div className="notification-dot">
                            {notification.read_at ? '✓' : '●'}
                          </div>
                          <div className="notification-copy">
                            <b>{notification.title}</b>
                            <p>{notification.message}</p>
                            <small>
                              {dateText(notification.created_at)} ·{' '}
                              {notification.read_at ? 'Đã đọc' : 'Chưa đọc'}
                            </small>
                          </div>
                          {!notification.read_at && (
                            <button
                              type="button"
                              onClick={() => markNotificationRead(notification)}
                            >
                              Đánh dấu đã đọc
                            </button>
                          )}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="empty-inline">
                      <span>●</span>
                      <h3>Chưa có thông báo</h3>
                      <p>Thông báo về hóa đơn đặt cọc và tin đăng sẽ hiển thị tại đây.</p>
                    </div>
                  )}
                  <Pagination pagination={notificationsPage.pagination} onPageChange={notificationsPage.changePage} />
                </div>
              )}

              {/* Tab: Tin đã lưu */}
              {active === 'favorites' && (
                <div className="account-section">
                  <div className="account-section-head">
                    <div>
                      <h2>Tin đã lưu</h2>
                      <p>Danh sách phòng trọ bạn muốn xem lại.</p>
                    </div>
                    <span className="count-pill">{favoritesPage.pagination?.total ?? favorites.length} tin</span>
                  </div>

                  {favorites.length ? (
                    <div className="compact-favorite-list">
                      {favorites.map((room) => (
                        <button key={room.id} onClick={() => navigate(`/rooms/${room.id}`)}>
                          <span>
                            {room.cover_image ? <img src={room.cover_image} alt="" /> : '⌂'}
                          </span>
                          <b>{room.title}</b>
                          <strong>{money(room.price)}</strong>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="empty-inline">
                      <span>♡</span>
                      <h3>Danh sách yêu thích đang trống</h3>
                      <p>Lưu những phòng phù hợp để dễ dàng xem lại.</p>
                      <button className="secondary-submit" onClick={() => navigate('/')}>
                        Tìm phòng ngay
                      </button>
                    </div>
                  )}
                  <Pagination pagination={favoritesPage.pagination} onPageChange={favoritesPage.changePage} />
                </div>
              )}

              {/* Tab: Thông tin tài khoản */}
              {active === 'profile' && (
                <div className="account-section">
                  <div className="account-section-head">
                    <div>
                      <h2>Thông tin tài khoản</h2>
                      <p>Cập nhật thông tin để chủ trọ có thể trao đổi với bạn.</p>
                    </div>
                  </div>

                  <div className="profile-grid">
                    <form className="profile-card" onSubmit={saveProfile}>
                      <h3>Thông tin cá nhân</h3>
                      <label>
                        Họ và tên
                        <input
                          value={profile.full_name}
                          onChange={(e) =>
                            setProfile((old) => ({ ...old, full_name: e.target.value }))
                          }
                          required
                        />
                      </label>
                      <label>
                        Email
                        <input type="email" value={profile.email} disabled />
                      </label>
                      <label>
                        Số điện thoại
                        <input
                          value={profile.phone}
                          onChange={(e) =>
                            setProfile((old) => ({ ...old, phone: e.target.value }))
                          }
                          required
                        />
                      </label>
                      <button className="primary-submit">Lưu thay đổi</button>
                    </form>

                    <form className="profile-card" onSubmit={changePassword}>
                      <h3>Đổi mật khẩu</h3>
                      <label>
                        Mật khẩu hiện tại
                        <input
                          type="password"
                          value={password.current_password}
                          onChange={(e) =>
                            setPassword((old) => ({ ...old, current_password: e.target.value }))
                          }
                          required
                        />
                      </label>
                      <label>
                        Mật khẩu mới
                        <input
                          type="password"
                          minLength="8"
                          value={password.new_password}
                          onChange={(e) =>
                            setPassword((old) => ({ ...old, new_password: e.target.value }))
                          }
                          required
                        />
                      </label>
                      <button className="secondary-submit">Cập nhật mật khẩu</button>
                    </form>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  )
}
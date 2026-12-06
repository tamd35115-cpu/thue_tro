import { useCallback, useEffect, useState } from 'react'
import { normalizeRoom, unwrapData } from '../services/api.js'
import { dateText, fullMoney } from '../utils/format.js'
import Pagination from '../components/Pagination.jsx'
import useServerPagination from '../hooks/useServerPagination.js'

export default function RoomDetailPage({ roomId, api, user, navigate, notify, onRequireLogin }) {
  const [room, setRoom] = useState(null)
  const [selectedImage, setSelectedImage] = useState(0)
  const [reviewForm, setReviewForm] = useState({ rating: 5, comment: '' })
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const fetchReviews = useCallback(
    ({ page, limit }) => api.get(`/rooms/${roomId}/reviews?page=${page}&limit=${limit}`),
    [api, roomId],
  )

  const reviewsPage = useServerPagination({ fetchPage: fetchReviews, limit: 5 })
  const reviews = reviewsPage.items

  useEffect(() => {
    reviewsPage.resetPage()
  }, [roomId, reviewsPage.resetPage])

  useEffect(() => {
    let alive = true

    api.get(`/rooms/${roomId}`)
      .then((roomResult) => {
        if (alive) setRoom(normalizeRoom(unwrapData(roomResult)))
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })

    return () => {
      alive = false
    }
  }, [roomId]) // eslint-disable-line react-hooks/exhaustive-deps

  const createDepositInvoice = async () => {
    if (!user) {
      onRequireLogin()
      return
    }

    setBusy('deposit')

    try {
      const result = await api.post(`/invoices/rooms/${room.id}`, {})
      const invoice = unwrapData(result)

      if (!invoice?.id) {
        throw new Error('Máy chủ chưa trả về mã hóa đơn.')
      }

      notify('Đã tạo hóa đơn và giữ phòng tạm thời.', 'success')
      navigate(`/payment/${invoice.id}`)
    } catch (requestError) {
      notify(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const addReview = async (event) => {
    event.preventDefault()

    if (!user) {
      onRequireLogin()
      return
    }

    setBusy('review')

    try {
      await api.post(`/rooms/${roomId}/reviews`, {
        rating: Number(reviewForm.rating),
        comment: reviewForm.comment.trim() || null,
      })

      reviewsPage.resetPage()
      reviewsPage.refresh()
      setReviewForm({ rating: 5, comment: '' })
      notify('Đã gửi đánh giá.', 'success')
    } catch (requestError) {
      notify(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  if (error) {
    return (
      <main className="container page-state">
        <h2>Không thể tải thông tin phòng</h2>
        <p>{error}</p>
        <button
          className="primary-submit narrow-button"
          onClick={() => navigate('/')}
        >
          Quay lại danh sách
        </button>
      </main>
    )
  }

  if (!room) {
    return (
      <main className="container loading-panel detail-loading">
        <span className="spinner" /> Đang tải thông tin phòng...
      </main>
    )
  }

  const images = room.images?.length
    ? room.images
    : room.cover_image
      ? [room.cover_image]
      : []

  const ownerName = room.owner_name || room.tenChuTro || 'Chủ trọ'
  const ownerPhone = String(room.owner_phone || '').trim()
  const ownerPhoneTel = ownerPhone.replace(/[^\d+]/g, '')
  const ownerZaloLink = room.owner_zalo_link || ''

  // Phân biệt phòng đã đặt cọc và phòng mới được giữ chỗ.
  const reservationIsPaid =
    room.booking_status === 'reserved' &&
    room.reservation_payment_status === 'paid'

  // Địa chỉ được lấy trực tiếp từ dữ liệu Backend.
  const fullAddress = [
    room.address_detail,
    room.commune_name,
    room.province_name,
    'Việt Nam',
  ]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(', ')

  const hasRoomAddress = Boolean(
    room.address_detail || room.commune_name || room.province_name
  )

  // Dùng URL nhúng Google Maps không cần API Key.
  const googleMapUrl = hasRoomAddress
    ? `https://maps.google.com/maps?q=${encodeURIComponent(fullAddress)}&z=16&hl=vi&ie=UTF8&iwloc=&output=embed`
    : ''

  const googleDirectionsUrl = hasRoomAddress
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(fullAddress)}`
    : ''

  return (
    <main className="container detail-page">
      <div className="breadcrumb">
        <button onClick={() => navigate('/')}>Trang chủ</button>
        <b>›</b>
        <span>Chi tiết phòng trọ</span>
      </div>

      <div className="detail-title-row">
        <div>
          <span className="section-kicker">THÔNG TIN PHÒNG CHO THUÊ</span>
          <h1>{room.title}</h1>
          <p>
            ⌖ {room.address_detail}, {room.commune_name}, {room.province_name}
          </p>
        </div>

        <div className="detail-price">
          <strong>{fullMoney(room.price)}</strong>
          <span>/ tháng</span>
        </div>
      </div>

      <div className="detail-layout">
        <div className="detail-content">
          <section className="detail-gallery">
            <div className="detail-main-image">
              {images[0] ? (
                <img
                  src={images[selectedImage] || images[0]}
                  alt={room.title}
                />
              ) : (
                <span>⌂</span>
              )}
            </div>

            {images.length > 1 && (
              <div className="detail-thumbnails">
                {images.map((image, index) => (
                  <button
                    key={`${image}-${index}`}
                    className={selectedImage === index ? 'selected' : ''}
                    onClick={() => setSelectedImage(index)}
                  >
                    <img src={image} alt={`Ảnh phòng ${index + 1}`} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="detail-panel">
            <h2>Thông tin chi tiết</h2>

            <div className="detail-facts">
              <div>
                <small>MỨC GIÁ</small>
                <b>{fullMoney(room.price)} / tháng</b>
              </div>

              <div>
                <small>DIỆN TÍCH</small>
                <b>{room.area} m²</b>
              </div>

              <div>
                <small>KHU VỰC</small>
                <b>{room.commune_name || 'Đang cập nhật'}</b>
              </div>

              <div>
                <small>NGÀY ĐĂNG</small>
                <b>{dateText(room.created_at)}</b>
              </div>
            </div>

            <h3>Mô tả phòng</h3>
            <p className="detail-description">
              {room.description || 'Chủ trọ chưa cập nhật mô tả chi tiết.'}
            </p>

            <p className="detail-address">
              <b>Địa chỉ:</b> {room.address_detail}, {room.commune_name},{' '}
              {room.province_name}
            </p>
          </section>

          <section className="detail-panel">
            <div className="panel-title-row">
              <h2>Đánh giá từ người thuê</h2>
              <span className="review-average">
                ★ {room.rating || '—'}
                <small>
                  ({reviewsPage.pagination?.total ?? room.review_count ?? reviews.length} đánh giá)
                </small>
              </span>
            </div>

            {reviewsPage.loading ? (
              <p className="muted">Đang tải đánh giá...</p>
            ) : reviewsPage.error ? (
              <p className="inline-error">{reviewsPage.error}</p>
            ) : reviews.length ? (
              <div className="review-list">
                {reviews.map((review) => (
                  <article className="review-item" key={review.id}>
                    <span className="review-avatar">
                      {(review.full_name || review.hoTen || 'U').slice(0, 1)}
                    </span>

                    <div>
                      <b>{review.full_name || review.hoTen || 'Người dùng'}</b>
                      <span className="review-stars">
                        {'★'.repeat(Math.round(review.rating ?? review.soSao ?? 5))}
                      </span>
                      <p>
                        {review.comment || review.binhLuan || 'Không có nội dung.'}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="muted">Chưa có đánh giá cho phòng này.</p>
            )}

            <Pagination
              pagination={reviewsPage.pagination}
              onPageChange={reviewsPage.changePage}
            />

            {user && String(room.user_id) !== String(user.id) && (
              <form className="review-form" onSubmit={addReview}>
                <h3>Chia sẻ đánh giá của bạn</h3>

                <label>
                  Số sao
                  <select
                    value={reviewForm.rating}
                    onChange={(event) =>
                      setReviewForm((old) => ({
                        ...old,
                        rating: Number(event.target.value),
                      }))
                    }
                  >
                    <option value="5">5 sao - Rất tốt</option>
                    <option value="4">4 sao - Tốt</option>
                    <option value="3">3 sao - Bình thường</option>
                    <option value="2">2 sao - Chưa tốt</option>
                    <option value="1">1 sao - Không hài lòng</option>
                  </select>
                </label>

                <label>
                  Nhận xét
                  <textarea
                    rows="3"
                    maxLength="2000"
                    value={reviewForm.comment}
                    onChange={(event) =>
                      setReviewForm((old) => ({
                        ...old,
                        comment: event.target.value,
                      }))
                    }
                    placeholder="Chia sẻ trải nghiệm của bạn..."
                  />
                </label>

                <button
                  className="secondary-submit"
                  disabled={busy === 'review'}
                >
                  {busy === 'review' ? 'Đang gửi...' : 'Gửi đánh giá'}
                </button>
              </form>
            )}
          </section>

          <section className="detail-panel room-map-panel">
            <div className="panel-title-row">
              <h2>Vị trí phòng trọ</h2>
            </div>

            {hasRoomAddress ? (
              <>
                <p className="detail-address">
                  <b>Địa chỉ:</b> {fullAddress}
                </p>

                <iframe
                  title={`Bản đồ vị trí: ${room.title}`}
                  src={googleMapUrl}
                  width="100%"
                  height="360"
                  style={{
                    border: 0,
                    borderRadius: '12px',
                    display: 'block',
                  }}
                  loading="lazy"
                  allowFullScreen
                  referrerPolicy="no-referrer-when-downgrade"
                />

                <a
                  className="map-direction-link"
                  style={{
                    display: 'inline-block',
                    marginTop: '14px',
                    color: '#2563eb',
                    fontWeight: 600,
                    textDecoration: 'none',
                  }}
                  href={googleDirectionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Xem chỉ đường trên Google Maps ↗
                </a>
              </>
            ) : (
              <p className="muted">
                Chủ trọ chưa cung cấp địa chỉ để hiển thị bản đồ.
              </p>
            )}
          </section>
        </div>

        <aside className="detail-sidebar">
          <section className="owner-card">
            <h3>Thông tin người cho thuê</h3>

            <div className="owner-profile">
              <span className="owner-avatar">
                {ownerName.slice(0, 1).toUpperCase()}
              </span>

              <div>
                <b>{ownerName}</b>
                <small>Người đăng tin</small>
              </div>
            </div>

            {String(room.user_id) === String(user?.id) ? (
              <div className="owner-info-note">
                Đây là tin đăng của bạn.
              </div>
            ) : ownerZaloLink ? (
              <div className="zalo-chat-panel">
                <h4>Trao đổi trực tiếp với chủ trọ</h4>
                <p>
                  Nhắn tin cho chủ trọ qua Zalo để hỏi thêm thông tin và hẹn lịch xem phòng.
                </p>

                {ownerPhone && (
                  <div className="revealed-phone">
                    <small>SỐ ĐIỆN THOẠI</small>
                    <b>
                      <a href={`tel:${ownerPhoneTel}`}>{ownerPhone}</a>
                    </b>
                  </div>
                )}

                <a
                  className="zalo-chat-button"
                  href={ownerZaloLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span className="zalo-chat-mark">Zalo</span>
                  Nhắn tin qua Zalo
                </a>
              </div>
            ) : (
              <p className="muted">
                Người đăng chưa có liên kết Zalo.
              </p>
            )}

            {String(room.user_id) !== String(user?.id) && (
              <div className="deposit-action-card">
                <div className="deposit-action-heading">
                  <span>TIỀN ĐẶT CỌC</span>
                  <strong>
                    {Number(room.deposit) > 0
                      ? fullMoney(room.deposit)
                      : 'Chưa thiết lập'}
                  </strong>
                </div>

                {room.booking_status === 'available' &&
                Number(room.deposit) > 0 ? (
                  <button
                    className="deposit-button"
                    onClick={createDepositInvoice}
                    disabled={busy === 'deposit'}
                  >
                    {busy === 'deposit'
                      ? 'Đang tạo hóa đơn...'
                      : 'Đặt cọc giữ phòng'}
                  </button>
                ) : (
                  <p className="deposit-unavailable">
                    {room.booking_status === 'reserved'
                      ? reservationIsPaid
                        ? 'Phòng đã được đặt cọc thành công.'
                        : 'Phòng đang được giữ chỗ, chờ hoàn tất thanh toán.'
                      : room.booking_status === 'rented'
                        ? 'Phòng đã được cho thuê.'
                        : 'Chủ trọ chưa cung cấp tiền đặt cọc.'}
                  </p>
                )}

                <small>
                  Sau khi tạo hóa đơn, bạn có thể thanh toán qua VNPAY (ngân hàng)
                  hoặc quét mã QR Pay. Phòng được giữ tạm thời trong 15 phút.
                </small>
              </div>
            )}

            <p className="safety-note">
              Chỉ đặt cọc sau khi đã xem phòng và xác minh thông tin người cho thuê.
            </p>
          </section>

          <section className="sidebar-box detail-save-box">
            <button
              onClick={() => {
                if (!user) {
                  onRequireLogin()
                } else {
                  api.post(`/favorites/${room.id}`, {})
                    .then(() => notify('Đã lưu tin yêu thích.', 'success'))
                    .catch((requestError) =>
                      notify(requestError.message, 'error')
                    )
                }
              }}
            >
              ♡ Lưu tin này
            </button>

            <button onClick={() => navigate('/')}>
              ← Quay lại kết quả tìm kiếm
            </button>
          </section>
        </aside>
      </div>
    </main>
  )
}
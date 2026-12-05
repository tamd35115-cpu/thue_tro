import { useCallback } from 'react';
import RoomCard from '../components/RoomCard.jsx';
import Pagination from '../components/Pagination.jsx';
import useServerPagination from '../hooks/useServerPagination.js';
import { normalizeRoom } from '../services/api.js';

export default function FavoritesPage({ api, navigate, user, notify, onRequireLogin }) {
  const fetchFavorites = useCallback(
    ({ page, limit }) => api.get(`/favorites?page=${page}&limit=${limit}`),
    [api],
  );
  const favoritesPage = useServerPagination({ fetchPage: fetchFavorites, limit: 8, enabled: Boolean(user) });
  const rooms = favoritesPage.items.map((item) => normalizeRoom(item.room ?? item));

  const remove = async (room) => {
    try {
      await api.delete(`/favorites/${room.listing_id || room.id}`);
      favoritesPage.refresh();
      notify('Đã bỏ lưu tin.', 'success');
    } catch (requestError) {
      notify(requestError.message, 'error');
    }
  };

  return (
    <main className="container saved-page">
      <div className="page-heading">
        <span className="section-kicker">DANH SÁCH CÁ NHÂN</span>
        <h1>Tin đăng đã lưu</h1>
        <p>Lưu lại những lựa chọn phù hợp để xem lại bất cứ lúc nào.</p>
      </div>

      {!user ? (
        <div className="empty-inline">
          <h3>Đăng nhập để xem tin đã lưu</h3>
          <button className="primary-submit narrow-button" onClick={onRequireLogin}>Đăng nhập</button>
        </div>
      ) : favoritesPage.loading ? (
        <div className="loading-panel"><span className="spinner" /> Đang tải danh sách...</div>
      ) : favoritesPage.error ? (
        <div className="inline-error">{favoritesPage.error}</div>
      ) : rooms.length ? (
        <>
          <div className="result-count">Bạn đã lưu <b>{favoritesPage.pagination?.total ?? rooms.length}</b> phòng trọ</div>
          <div className="saved-room-grid">
            {rooms.map((room) => (
              <div key={room.id}>
                <RoomCard room={room} onSelect={(id) => navigate(`/rooms/${id}`)} />
                <button className="remove-saved" onClick={() => remove(room)}>Bỏ khỏi danh sách đã lưu</button>
              </div>
            ))}
          </div>
          <Pagination pagination={favoritesPage.pagination} onPageChange={favoritesPage.changePage} />
        </>
      ) : (
        <div className="empty-inline">
          <span>♡</span>
          <h3>Bạn chưa lưu tin đăng nào</h3>
          <p>Nhấn biểu tượng trái tim ở tin đăng để lưu phòng yêu thích.</p>
          <button className="secondary-submit" onClick={() => navigate('/')}>Khám phá phòng trọ</button>
        </div>
      )}
    </main>
  );
}

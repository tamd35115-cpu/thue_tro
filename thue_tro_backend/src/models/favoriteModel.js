import { query, execute } from "../utils/sql.js";

const favoriteWhere = `
  FROM favorites f
  JOIN rooms r ON r.id = f.room_id
  JOIN users owner ON owner.id = r.user_id
  LEFT JOIN invoices reserved_invoice
    ON reserved_invoice.id = r.reserved_invoice_id
  WHERE f.user_id = ?
    AND r.status = 'approved'
    AND r.deleted_at IS NULL
    AND owner.deleted_at IS NULL
    AND owner.account_status = 'active'
`;

export const favoriteModel = {
  async list(userId, limit, offset) {
    const rows = await query(
      `SELECT
        r.*,
        f.created_at AS favorited_at,
        reserved_invoice.status AS reservation_payment_status
       ${favoriteWhere}
       ORDER BY f.created_at DESC, f.room_id DESC
       LIMIT ? OFFSET ?`,
      [userId, limit, offset],
    );

    const [count] = await query(`SELECT COUNT(*) AS total ${favoriteWhere}`, [
      userId,
    ]);

    return {
      rows,
      total: Number(count.total),
    };
  },

  listIds(userId) {
    return query("SELECT room_id FROM favorites WHERE user_id = ?", [userId]);
  },

  add(userId, roomId) {
    return execute(
      "INSERT IGNORE INTO favorites (user_id, room_id) VALUES (?, ?)",
      [userId, roomId],
    );
  },

  remove(userId, roomId) {
    return execute("DELETE FROM favorites WHERE user_id = ? AND room_id = ?", [
      userId,
      roomId,
    ]);
  },

  check(userId, roomId) {
    return query(
      `SELECT 1 AS is_favorite
       FROM favorites
       WHERE user_id = ? AND room_id = ?
       LIMIT 1`,
      [userId, roomId],
    );
  },
};

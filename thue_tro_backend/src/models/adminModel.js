import { query, execute } from "../utils/sql.js";

function addDateFilters(where, params, column, { from, to }) {
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
    where.push(`DATE(${column}) >= ?`);
    params.push(from);
  }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    where.push(`DATE(${column}) <= ?`);
    params.push(to);
  }
}

export const adminModel = {
  async dashboard() {
    const [users] = await query(
      "SELECT COUNT(*) AS total FROM users WHERE deleted_at IS NULL",
    );
    const [rooms] = await query(
      "SELECT COUNT(*) AS total FROM rooms WHERE deleted_at IS NULL",
    );
    const [pending] = await query(
      "SELECT COUNT(*) AS total FROM rooms WHERE status = 'pending' AND deleted_at IS NULL",
    );
    const [pendingInvoices] = await query(
      "SELECT COUNT(*) AS total FROM invoices WHERE status = 'pending'",
    );

    return {
      users: Number(users.total),
      rooms: Number(rooms.total),
      pending_rooms: Number(pending.total),
      pending_invoices: Number(pendingInvoices.total),
    };
  },

  async listUsers(filters = {}, limit, offset) {
    const where = ["u.deleted_at IS NULL"];
    const params = [];

    if (filters.keyword?.trim()) {
      const keyword = `%${filters.keyword.trim()}%`;
      where.push("(u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)");
      params.push(keyword, keyword, keyword);
    }

    if (["user", "admin"].includes(filters.role)) {
      where.push("u.role = ?");
      params.push(filters.role);
    }

    if (["active", "locked"].includes(filters.account_status)) {
      where.push("u.account_status = ?");
      params.push(filters.account_status);
    }

    addDateFilters(where, params, "u.created_at", filters);

    const whereSql = where.join(" AND ");

    const rows = await query(
      `SELECT
        u.id,
        u.full_name,
        u.email,
        u.phone,
        u.role,
        u.account_status,
        u.created_at,
        (
          SELECT COUNT(*)
          FROM rooms r
          WHERE r.user_id = u.id AND r.deleted_at IS NULL
        ) AS room_count,
        (
          SELECT COUNT(*)
          FROM invoices i
          WHERE i.tenant_id = u.id OR i.owner_id = u.id
        ) AS invoice_count
       FROM users u
       WHERE ${whereSql}
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    const [count] = await query(
      `SELECT COUNT(*) AS total
       FROM users u
       WHERE ${whereSql}`,
      params,
    );

    return {
      rows,
      total: Number(count.total),
    };
  },

  async getUserDetail(id) {
    const rows = await query(
      `SELECT
        u.id,
        u.full_name,
        u.email,
        u.phone,
        u.zalo_link,
        u.role,
        u.account_status,
        u.created_at,
        u.updated_at,
        (
          SELECT COUNT(*)
          FROM rooms r
          WHERE r.user_id = u.id AND r.deleted_at IS NULL
        ) AS room_count,
        (
          SELECT COUNT(*)
          FROM invoices i
          WHERE i.tenant_id = u.id OR i.owner_id = u.id
        ) AS invoice_count
       FROM users u
       WHERE u.id = ? AND u.deleted_at IS NULL
       LIMIT 1`,
      [id],
    );

    return rows[0] || null;
  },

  lockUser(id) {
    return execute(
      `UPDATE users
       SET account_status = 'locked'
       WHERE id = ?
         AND role <> 'admin'
         AND deleted_at IS NULL`,
      [id],
    );
  },

  unlockUser(id) {
    return execute(
      `UPDATE users
       SET account_status = 'active'
       WHERE id = ? AND deleted_at IS NULL`,
      [id],
    );
  },

  softDeleteUser(id) {
    return execute(
      `UPDATE users
       SET deleted_at = NOW(),
           account_status = 'locked'
       WHERE id = ?
         AND role <> 'admin'
         AND deleted_at IS NULL`,
      [id],
    );
  },
};

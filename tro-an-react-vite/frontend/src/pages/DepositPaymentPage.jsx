import { useEffect, useState } from 'react'
import { unwrapData } from '../services/api.js'
import { dateText, fullMoney } from '../utils/format.js'


const VNPAY_RESPONSE_MESSAGES = {
  '00': 'Thanh toán thành công tại VNPay.',
  '07': 'Giao dịch đã bị trừ tiền nhưng bị VNPay đánh dấu nghi ngờ. Không thanh toán lại; giao dịch cần được quản trị viên đối soát.',
  '09': 'Thẻ/tài khoản chưa đăng ký dịch vụ Internet Banking tại ngân hàng.',
  '10': 'Thông tin xác thực thẻ/tài khoản không đúng quá số lần cho phép.',
  '11': 'Đã hết thời gian chờ thanh toán. Vui lòng thực hiện lại khi hóa đơn còn hạn.',
  '12': 'Thẻ/tài khoản ngân hàng đang bị khóa.',
  '13': 'Mật khẩu xác thực giao dịch (OTP) không chính xác.',
  '24': 'Bạn đã chủ động hủy giao dịch tại VNPay.',
  '51': 'Tài khoản không đủ số dư để thực hiện giao dịch.',
  '65': 'Tài khoản đã vượt quá hạn mức giao dịch trong ngày.',
  '75': 'Ngân hàng thanh toán đang bảo trì. Vui lòng thử lại sau.',
  '79': 'Bạn nhập sai mật khẩu thanh toán quá số lần quy định.',
  '99': 'Giao dịch gặp lỗi khác từ hệ thống VNPay.',
}

const VNPAY_TRANSACTION_MESSAGES = {
  '00': 'Giao dịch đã được thanh toán thành công tại VNPay.',
  '01': 'Giao dịch chưa hoàn tất, đang chờ kết quả xử lý.',
  '02': 'Giao dịch bị lỗi tại VNPay.',
  '04': 'Giao dịch bị đảo. Ngân hàng có thể đã ghi nợ nhưng giao dịch không thành công tại VNPay; cần kiểm tra việc hoàn trả.',
  '05': 'VNPay đang xử lý giao dịch hoàn tiền.',
  '06': 'VNPay đã gửi yêu cầu hoàn tiền sang ngân hàng.',
  '07': 'Giao dịch bị VNPay đánh dấu nghi ngờ gian lận và cần được đối soát.',
  '09': 'Yêu cầu hoàn trả bị từ chối.',
}

function describeVnpayResult(responseCode, transactionStatus) {
  const response = String(responseCode || '')
  const status = String(transactionStatus || '')
  if (response === '07') return VNPAY_RESPONSE_MESSAGES['07']
  if (status === '07') return VNPAY_TRANSACTION_MESSAGES['07']
  if (status === '04') return VNPAY_TRANSACTION_MESSAGES['04']
  if (response === '00' && status === '00') return VNPAY_RESPONSE_MESSAGES['00']
  if (response && response !== '00') {
    return VNPAY_RESPONSE_MESSAGES[response] || `VNPay trả về mã lỗi ${response}. Giao dịch chưa được xác nhận thành công.`
  }
  if (status && status !== '00') {
    return VNPAY_TRANSACTION_MESSAGES[status] || `Trạng thái giao dịch tại VNPay là ${status}. Giao dịch chưa được xác nhận thành công.`
  }
  return 'VNPay chưa cung cấp đủ thông tin để xác định kết quả giao dịch.'
}

const STATUS_LABELS = {
  pending: 'Chờ thanh toán',
  paid: 'Đã thanh toán',
  expired: 'Đã hết hạn',
  cancelled: 'Đã hủy',
  refund_pending: 'Chờ đối soát / hoàn tiền',
  refunded: 'Đã hoàn tiền',
}

function dateTimeText(value) {
  if (!value) return 'Chưa xác định'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Chưa xác định'
    : date.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
}

export default function DepositPaymentPage({ invoiceId, api, user, navigate, notify }) {
  const [invoice, setInvoice] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('vnpay')
  const [paymentError, setPaymentError] = useState('')
  const [verificationMessage, setVerificationMessage] = useState('')
  const [returnParams] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return {
      responseCode: params.get('vnp_ResponseCode') || '',
      transactionStatus: params.get('vnp_TransactionStatus') || '',
    }
  })
  const returnCode = returnParams.responseCode

  const pollingTransaction = invoice?.transactions?.[0] || null

  useEffect(() => {
    let alive = true
    let timer = null
    const verifyUntil = Date.now() + 90_000
    const initialLoad = !invoice

    const fetchLatestInvoice = async (initial = false) => {
      try {
        const result = await api.get(`/invoices/${invoiceId}`)
        if (!alive) return

        const nextInvoice = unwrapData(result)
        setInvoice(nextInvoice)
        const latestTransaction = nextInvoice?.transactions?.[0]
        const transactionFinal = ['success', 'failed', 'cancelled'].includes(latestTransaction?.status)
        const isSepayPending = latestTransaction?.provider === 'sepay' && latestTransaction?.status === 'pending'

        if (transactionFinal || (nextInvoice?.status !== 'pending' && latestTransaction?.status !== 'pending')) {
          setVerificationMessage('')
          return
        }

        // Vẫn theo dõi giao dịch đang pending ngay cả khi hóa đơn vừa hết hạn/hủy:
        // IPN đến muộn có thể chuyển hóa đơn sang refund_pending.
        if (isSepayPending) {
          if (nextInvoice?.status === 'pending') {
            setVerificationMessage('Đang chờ ngân hàng xác nhận khoản chuyển. Trọ An sẽ tự động cập nhật khi nhận được tiền.')
          } else {
            setVerificationMessage('Hóa đơn đã hết hạn hoặc được hủy nhưng giao dịch QR chưa có kết quả cuối. Nếu bạn đã chuyển tiền, vui lòng không chuyển lần nữa và liên hệ quản trị viên để đối soát.')
          }
          if (Date.now() < verifyUntil || nextInvoice?.status === 'pending') {
            timer = window.setTimeout(() => fetchLatestInvoice(false), 2000)
          }
        } else if (latestTransaction?.status === 'pending') {
          const storedProviderResponse = latestTransaction.provider_response || {}
          const latestResponseCode = storedProviderResponse.vnp_ResponseCode || returnCode
          const latestTransactionStatus = storedProviderResponse.vnp_TransactionStatus || returnParams.transactionStatus
          const gatewayResultText = latestResponseCode
            ? `VNPay đã trả kết quả: ${storedProviderResponse.vnp_ResultMessage || describeVnpayResult(latestResponseCode, latestTransactionStatus)} Mã phản hồi: ${latestResponseCode}${latestTransactionStatus ? ` · Trạng thái: ${latestTransactionStatus}` : ''}.`
            : ''
          if (Date.now() < verifyUntil) {
            setVerificationMessage(
              gatewayResultText
                ? `${gatewayResultText} Trọ An vẫn đang chờ IPN hợp lệ để cập nhật hóa đơn.`
                : 'Giao dịch đang chờ VNPay xác nhận. Trọ An sẽ tự kiểm tra trạng thái trong tối đa 90 giây.',
            )
            timer = window.setTimeout(() => fetchLatestInvoice(false), 2000)
          } else {
            setVerificationMessage(
              gatewayResultText
                ? `${gatewayResultText} Chưa nhận được IPN xác nhận từ VNPay. Không thực hiện thanh toán lại khi giao dịch cũ chưa rõ kết quả; hãy làm mới trạng thái hoặc liên hệ quản trị viên.`
                : 'Chưa nhận được xác nhận IPN từ VNPay. Hãy kiểm tra lại sau; không thực hiện thanh toán lần nữa khi giao dịch cũ chưa rõ kết quả.',
            )
          }
        } else if (returnCode) {
          setVerificationMessage(`VNPAY đã trả mã phản hồi ${returnCode}, nhưng chưa có trạng thái giao dịch được xác nhận trong hệ thống.`)
        }
      } catch (requestError) {
        if (!alive) return
        if (initial) setError(requestError.message)
        else {
          setVerificationMessage('Chưa thể kết nối để kiểm tra giao dịch. Trọ An sẽ tự động thử lại; bạn không cần tải lại trang.')
          if (pollingTransaction?.provider === 'sepay' && invoice?.status === 'pending') {
            timer = window.setTimeout(() => fetchLatestInvoice(false), 2000)
          }
        }
      } finally {
        if (alive && initial) setLoading(false)
      }
    }

    if (initialLoad) {
      setLoading(true)
      setError('')
    }
    fetchLatestInvoice(initialLoad)

    return () => {
      alive = false
      if (timer) window.clearTimeout(timer)
    }
  }, [
    invoiceId,
    returnCode,
    returnParams.transactionStatus,
    invoice?.status,
    pollingTransaction?.id,
    pollingTransaction?.provider,
    pollingTransaction?.status,
  ]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (invoice?.status === 'paid' && invoice.transactions?.[0]?.provider === 'sepay') {
      notify('Thanh toán chuyển khoản đã được xác nhận thành công.', 'success')
    }
  }, [invoice?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  const startPayment = async () => {
    setBusy(true)
    setPaymentError('')
    try {
      const result = await api.post(`/invoices/${invoiceId}/payments`, { method: paymentMethod })
      const payment = unwrapData(result)
      if (!payment?.payment_url) throw new Error('Máy chủ chưa trả về thông tin thanh toán.')
      if (paymentMethod === 'sepay') {
        const invoiceResult = await api.get(`/invoices/${invoiceId}`)
        setInvoice(unwrapData(invoiceResult))
        setVerificationMessage('Đã tạo QR. Hãy quét mã và chuyển đúng số tiền, nội dung hiển thị. Trọ An đang tự động kiểm tra giao dịch mỗi 2 giây; khi ngân hàng xác nhận tiền vào, trạng thái sẽ chuyển thành công mà không cần bạn làm mới trang.')
        notify('Đã tạo mã QR chuyển khoản.', 'success')
        setBusy(false)
        return
      }
      window.location.assign(payment.payment_url)
    } catch (requestError) {
      setPaymentError(requestError.message)
      notify(requestError.message, 'error')
      setBusy(false)
    }
  }

  const cancelInvoice = async () => {
    if (!window.confirm('Bạn muốn hủy hóa đơn này và giải phóng phòng?')) return
    setBusy(true)
    try {
      const result = await api.post(`/invoices/${invoiceId}/cancel`, {})
      setInvoice(unwrapData(result))
      notify('Đã hủy hóa đơn đặt cọc.', 'success')
    } catch (requestError) {
      notify(requestError.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return <main className="container loading-panel payment-loading"><span className="spinner" /> Đang tải hóa đơn...</main>
  }

  if (error || !invoice) {
    return (
      <main className="container page-state">
        <h2>Không thể tải hóa đơn</h2>
        <p>{error || 'Không tìm thấy hóa đơn đặt cọc.'}</p>
        <button className="primary-submit narrow-button" onClick={() => navigate('/account')}>Quay lại tài khoản</button>
      </main>
    )
  }

  const isTenant = String(invoice.tenant_id) === String(user?.id)
  const statusLabel = STATUS_LABELS[invoice.status] || invoice.status
  const latestTransaction = invoice.transactions?.[0] || null
  const address = [invoice.address_detail, invoice.commune_name, invoice.province_name].filter(Boolean).join(', ')
  const providerResult = latestTransaction?.provider_response || {}
  const resultCode = providerResult.vnp_ResponseCode || returnCode
  const resultTransactionStatus = providerResult.vnp_TransactionStatus || returnParams.transactionStatus
  const transactionResultMessage = providerResult.vnp_ResultMessage
    || (resultCode ? describeVnpayResult(resultCode, resultTransactionStatus) : '')
  const awaitingGatewayResult = latestTransaction?.status === 'pending'
  const sepayDetails = latestTransaction?.provider === 'sepay' ? providerResult : null
  const hasSepayQr = Boolean(latestTransaction?.provider === 'sepay' && latestTransaction?.status === 'pending' && latestTransaction?.payment_url)

  return (
    <main className="container payment-page">
      <div className="breadcrumb">
        <button onClick={() => navigate('/')}>Trang chủ</button><b>›</b>
        <button onClick={() => navigate('/account')}>Tài khoản</button><b>›</b>
        <span>Thanh toán đặt cọc</span>
      </div>

      <div className="payment-heading">
        <span className="section-kicker">TRỌ AN · HÓA ĐƠN ĐẶT CỌC</span>
        <h1>Thanh toán tiền đặt cọc</h1>
        <p>Kiểm tra thông tin hóa đơn và trạng thái giữ phòng của bạn.</p>
      </div>

      <div className="payment-layout">
        <section className="payment-main-card">
          <div className="payment-status-row">
            <div>
              <small>TRẠNG THÁI HÓA ĐƠN</small>
              <h2>{statusLabel}</h2>
            </div>
            <span className={`invoice-status invoice-status-${invoice.status}`}>{statusLabel}</span>
          </div>

          <div className="payment-room-summary">
            <div className="payment-room-image">
              {invoice.cover_image ? <img src={invoice.cover_image} alt={invoice.room_title} /> : '⌂'}
            </div>
            <div>
              <b>{invoice.room_title}</b>
              <span>{address || 'Chưa cập nhật địa chỉ'}</span>
              <small>Mã hóa đơn: {invoice.invoice_code}</small>
            </div>
          </div>

          <div className="payment-amount-panel">
            <span>SỐ TIỀN ĐẶT CỌC</span>
            <strong>{fullMoney(invoice.amount)}</strong>
            <small>Số tiền được ghi nhận tại thời điểm tạo hóa đơn.</small>
          </div>

          <div className="payment-details-grid">
            <div><small>Người đặt cọc</small><b>{invoice.tenant_name}</b></div>
            <div><small>Chủ phòng</small><b>{invoice.owner_name}</b></div>
            <div><small>Ngày tạo</small><b>{dateTimeText(invoice.created_at)}</b></div>
            <div><small>Hạn thanh toán</small><b>{dateTimeText(invoice.expires_at)}</b></div>
          </div>

          {invoice.status === 'pending' ? (
            <div className="payment-pending-notice">
              <b>Phòng đang được giữ tạm thời</b>
              <p>Hóa đơn có thời hạn thanh toán 15 phút kể từ lúc tạo. Nếu hết hạn mà chưa thanh toán, hệ thống sẽ tự động giải phóng phòng.</p>

              {latestTransaction?.status === 'failed' && (
                <div className="payment-return-notice payment-return-notice--failed" role="status">
                  <b>Thanh toán thất bại</b>
                  <span>{transactionResultMessage || 'Giao dịch không được VNPay xác nhận thành công.'}</span>
                  Hóa đơn vẫn đang chờ thanh toán; bạn có thể thử lại khi hóa đơn còn hạn.
                </div>
              )}
              {latestTransaction?.status === 'cancelled' && (
                <div className="payment-return-notice payment-return-notice--failed" role="status">
                  <b>Giao dịch đã bị hủy</b>
                  <span>{transactionResultMessage || 'Bạn đã hủy giao dịch tại VNPay.'}</span>
                  Hóa đơn vẫn đang chờ thanh toán và có thể thử lại khi còn hạn.
                </div>
              )}
              {verificationMessage && <div className="payment-return-notice payment-return-notice--pending" role="status">{verificationMessage}</div>}
              {hasSepayQr && (
                <div className="sepay-payment-panel">
                  <div className="sepay-qr-wrap">
                    <img src={latestTransaction.payment_url} alt="Mã QR chuyển khoản đặt cọc Trọ An" />
                    <b>Quét QR bằng ứng dụng ngân hàng</b>
                    <small>Chuyển đúng số tiền và giữ nguyên nội dung chuyển khoản.</small>
                  </div>
                  <div className="sepay-payment-details">
                    <div><small>Ngân hàng</small><b>{sepayDetails.bank_code || 'Ngân hàng nhận'}</b></div>
                    <div><small>Số tài khoản</small><b>{sepayDetails.account_number || '—'}</b></div>
                    <div><small>Chủ tài khoản</small><b>{sepayDetails.account_name || '—'}</b></div>
                    <div><small>Số tiền</small><b>{fullMoney(latestTransaction.amount)}</b></div>
                    <div className="sepay-transfer-content"><small>Nội dung chuyển khoản</small><b>{sepayDetails.transfer_content || latestTransaction.order_code}</b></div>
                  </div>
                </div>
              )}
              {isTenant && !hasSepayQr && (
                <div className="payment-gateway-notice">
                  <span>CHỌN PHƯƠNG THỨC THANH TOÁN</span>
                  <label className={`payment-method-option ${paymentMethod === 'vnpay' ? 'selected' : ''}`}>
                    <input type="radio" name="paymentMethod" value="vnpay" checked={paymentMethod === 'vnpay'} onChange={() => setPaymentMethod('vnpay')} />
                    <span className="payment-method-icon">V</span>
                    <span className="payment-method-copy"><b>VNPAY · Ngân hàng</b><small>Thanh toán bằng thẻ ATM hoặc tài khoản ngân hàng nội địa.</small></span>
                  </label>
                  <label className={`payment-method-option ${paymentMethod === 'sepay' ? 'selected' : ''}`}>
                    <input type="radio" name="paymentMethod" value="sepay" checked={paymentMethod === 'sepay'} onChange={() => setPaymentMethod('sepay')} />
                    <span className="payment-method-icon payment-method-qr">QR</span>
                    <span className="payment-method-copy"><b>Chuyển khoản ngân hàng · VietQR</b><small>Quét mã QR có sẵn số tiền và nội dung hóa đơn; hệ thống tự xác nhận qua SePay.</small></span>
                  </label>

                  {paymentError && <small className="payment-error-text">{paymentError}</small>}
                  <button className="payment-start-button" type="button" onClick={startPayment} disabled={busy || awaitingGatewayResult}>
                    {busy ? (paymentMethod === 'sepay' ? 'Đang tạo mã QR...' : 'Đang kết nối VNPay...') : awaitingGatewayResult ? 'Đang chờ kết quả giao dịch...' : paymentMethod === 'sepay' ? 'Tạo mã QR chuyển khoản' : 'Tiếp tục đến VNPay'}
                  </button>
                </div>
              )}
              {isTenant && (
                <button className="danger-outline-button" disabled={busy} onClick={cancelInvoice}>
                  {busy ? 'Đang xử lý...' : 'Hủy hóa đơn và giải phóng phòng'}
                </button>
              )}
            </div>
          ) : (
              <div className="payment-result-notice">
              <b>{invoice.status === 'paid' ? 'Hóa đơn đã được thanh toán.' : invoice.status === 'expired' ? 'Hóa đơn đã hết thời hạn thanh toán.' : invoice.status === 'cancelled' ? 'Hóa đơn đã được hủy.' : invoice.status === 'refund_pending' ? (providerResult.vnp_ResponseCode === '07' || providerResult.vnp_TransactionStatus === '07' ? 'Giao dịch bị VNPay đánh dấu nghi ngờ, cần đối soát.' : providerResult.vnp_TransactionStatus === '04' ? 'Giao dịch bị đảo, cần kiểm tra việc hoàn trả với ngân hàng.' : 'Giao dịch cần được đối soát và xử lý hoàn tiền.') : statusLabel}</b>
              <p>{invoice.status === 'paid' ? 'Phòng đang ở trạng thái giữ chỗ. Chủ trọ và người thuê có thể tiếp tục trao đổi để hoàn tất việc thuê.' : invoice.status === 'refund_pending' ? (providerResult.vnp_ResponseCode === '07' || providerResult.vnp_TransactionStatus === '07' ? 'VNPay ghi nhận giao dịch có dấu hiệu bất thường. Trọ An chưa xác nhận đặt cọc; không thực hiện thanh toán lại và vui lòng liên hệ quản trị viên để kiểm tra.' : providerResult.vnp_TransactionStatus === '04' ? 'VNPay báo giao dịch đảo: có thể ngân hàng đã ghi nợ nhưng giao dịch không thành công tại VNPay. Hãy kiểm tra biến động số dư và liên hệ quản trị viên/ngân hàng; không thanh toán lại trong lúc đang đối soát.' : 'VNPay đã báo nhận tiền nhưng hóa đơn không còn đủ điều kiện giữ phòng. Vui lòng liên hệ quản trị viên để đối soát/hoàn tiền.') : 'Trạng thái hóa đơn được cập nhật từ hệ thống.'}</p>
              {invoice.status === 'refund_pending' && transactionResultMessage && (
                <div className="payment-return-notice payment-return-notice--pending" role="status">
                  <span>{transactionResultMessage}</span>
                </div>
              )}
              {['failed', 'cancelled'].includes(latestTransaction?.status) && transactionResultMessage && (
                <div className="payment-return-notice payment-return-notice--failed" role="status">
                  <b>{latestTransaction.status === 'cancelled' ? 'Kết quả giao dịch: Đã hủy' : 'Kết quả giao dịch: Thất bại'}</b>
                  <span>{transactionResultMessage}</span>
                </div>
              )}
              {latestTransaction?.status === 'pending' && verificationMessage && (
                <div className="payment-return-notice payment-return-notice--pending" role="status">{verificationMessage}</div>
              )}
            </div>
          )}

          <div className="payment-actions">
            <button className="primary-submit" onClick={() => navigate('/account')}>Về trang tài khoản</button>
          </div>
        </section>

        <aside className="payment-side-card">
          <h3>Lưu ý khi đặt cọc</h3>
          <ul>
            <li>Kiểm tra địa chỉ và thông tin chủ phòng trước khi thanh toán.</li>
            <li>Số tiền đặt cọc đã được lưu cố định trong hóa đơn.</li>
            <li>Không chia sẻ mã hóa đơn hoặc thông tin tài khoản cho người lạ.</li>
            <li>Chỉ coi giao dịch là thành công khi hệ thống xác nhận từ VNPAY hoặc webhook ngân hàng hợp lệ.</li>
          </ul>
          <button className="payment-back-link" onClick={() => navigate(`/rooms/${invoice.room_id}`)}>Xem lại thông tin phòng ↗</button>
        </aside>
      </div>
    </main>
  )
}

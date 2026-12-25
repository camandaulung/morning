# Plan — bản tin phải lên đều mỗi ngày

**Ngày:** 2026-12-25 · **Đầu vào:** full-repo review, adviser, technical architect, product owner · **Trạng thái:** code xong, QC xong

## Vấn đề chính

Lượt 9h lỗi 4 ngày liền (22–25/12). Bốn ngày trong tháng không có card nào. Nguyên nhân đo từ log GitHub Actions:

| # | Nguyên nhân | Bằng chứng |
|---|---|---|
| R1 | Quota free của Gemini là 20 request/ngày cho mỗi model. Request lỗi 503 có vẻ cũng bị tính. | Cửa sổ 22/12: 18 lỗi 503 + 2 lần thành công, rồi hết quota ngày |
| R2 | Hai alias dự phòng `gemini-flash-lite-latest` và `gemini-flash-latest` trả 404. SDK `google-genai` 3.x gọi API `v1` thay vì `v1beta`. | 1008 dòng log 404 |
| R3 | Google Search grounding không có trên gói free, nên lượt gọi dự phòng này luôn hỏng và vẫn tốn request. | Trang giá của Google |
| R4 | Không có timeout, nên job treo 6 giờ. | Run 04/12 và 23/12 |
| R5 | Cron của GitHub trễ nhiều giờ, nên bản "tối" chạy lúc trưa và chiếm mất lượt 22h. | Card 08/12 và 10–16/12 |

OpenAI hết credit và Jina trả 402. Code không sửa được hai việc này.

## Quyết định

1. **LLM:** gộp 3 topic mỗi request, chạy lần lượt. Một lượt chạy dùng 3 request, tối đa 12.
2. **Chuỗi model:** `gemini-3.8-flash` → `3.6-flash` → `3.5-flash-lite` → `3.1-flash-lite`, API `v1beta`. Lỗi 404, hết quota ngày hoặc timeout: bỏ model đó đến hết lượt chạy. Lỗi 503: chuyển model ngay. Mọi model đều quá tải: đợi 60 giây một lần rồi thử lại.
3. **Thứ tự topic:** Việt Nam, Tài chính, Tech, Trending, Lifestyle, Thể thao, Gaming, Giải trí, GameDev. Khi thiếu quota, tin quan trọng vẫn có.
4. **Card thiếu topic:** lượt sau chỉ tạo topic còn trống.
5. **Không có card sáng:** lượt 22h tạo card đầy đủ.
6. **Telegram:** tối đa 2 tin mỗi ngày. Bản sáng cần ít nhất 5 tin từ 2 topic. Tin bổ sung sau khi đã gửi sẽ nằm trong bản 22h.
7. **Thứ tự workflow:** tạo card → commit → gửi Telegram → commit cờ đã gửi. Lỗi Telegram không làm mất card.
8. **Cron trễ của GitHub:** bản sáng chỉ chạy 8h–21h, bản tối chỉ chạy từ 21h. Chạy tay thì không giới hạn.
9. **Bot:** dùng model lite, để chat không ăn quota của bản tin.
10. **Top tin tháng:** lần lượt từng topic, xen kẽ nửa cuối và nửa đầu tháng, ưu tiên tin mà bản tuần đã chọn.

## Gói việc

| Gói | Nội dung | Kiểm tra |
|---|---|---|
| A | Múi giờ, kiểm tra URL, JSON lạ, cửa sổ 32 ngày, nhãn tuần ISO | pytest |
| B | Bot: chuỗi model, lọc topic, HTML lỗi, rate limit, nhãn | vitest, tsc |
| C | Site: ngày VN, tuần, vẽ lại khi có dữ liệu mới | node, agent-browser |
| D | Top tin tháng, dựng lại tháng 11 | pytest, dữ liệu thật |
| E | `llm_client.py`: chuỗi model, trần request, timeout | pytest với lỗi 404/429/503 giả |
| F | `card_pipeline.py`, `generate_card.py`, `evening_update.py`: nhóm topic, bù topic thiếu | pytest |
| G | `notify-telegram.py`: cờ gửi một lần cho cả hai bản | pytest |
| H | `morning.yml`: thứ tự, `concurrency`, `timeout-minutes`, script injection | actionlint, run thật |

## Không làm hôm nay

- Chat ID trong `config.json`: ID vẫn nằm trong lịch sử git, và xoá sai sẽ làm rớt một người nhận. Cần tạo secret `TELEGRAM_CHAT_IDS` trước.
- Timeout khi đọc body trong bot (`http.ts`): hiếm gặp.
- `maxOutputTokens` nhỏ trong `gemini.ts`: chưa có bằng chứng lỗi.

## Chưa kiểm chứng được ở máy local

Key Gemini chỉ nằm trong GitHub Secrets. Ba model dự phòng và quota của chúng chỉ biết chắc sau lượt chạy thật đầu tiên.

## Trạng thái

| Gói | Kết quả |
|---|---|
| A–H | Xong. pytest, vitest, tsc, build đều đạt |
| QC pipeline + bot | 11/11 mục đạt. Đã sửa: chạy lại bản tối sau nửa đêm, backfill tháng đã bị cắt, tin LLM sai kiểu, tìm tin theo topic, backfill kèm bản tối |
| QC site | Không có lỗi chặn. Đã sửa: `config.json` chậm giữ trang trống, ngày trên thanh đầu trang theo giờ máy |

Giữ nguyên có chủ đích: nếu bản 22h đã gửi rồi một lượt sau thêm tin, tin đó chỉ lên site. Lý do: tối đa 2 tin nhắn mỗi ngày.

Lỗi cũ của site, chưa sửa: mở link chia sẻ của ngày hoặc tháng cũ luôn nhảy về ngày mới nhất; ngày ngoài 7 ngày gần nhất không được đánh dấu trên thanh điều hướng; tổng kết tuần nằm gần cuối danh sách.

// Mỗi giờ xoá thư của đường dự phòng còn sót quá 10 phút (máy đóng trang giữa chừng).
// Thư nay lưu ở Singapore; vẫn dọn cả kho cũ ở Mỹ cho sạch.
import { getStore } from '@netlify/blobs';

export default async () => {
  for (const region of ['ap-southeast-1', undefined]) {
    const st = getStore({ name: 'keoqua-relay', consistency: 'strong', ...(region ? { region } : {}) });
    const { blobs } = await st.list();
    for (const { key } of blobs) {
      const m = await st.getMetadata(key);
      if (!m || !(Date.now() - m.metadata.t < 10 * 60e3)) await st.delete(key);
    }
  }
};

export const config = { schedule: '@hourly' };

// Mỗi giờ xoá thư của đường dự phòng còn sót quá 10 phút (máy đóng trang giữa chừng).
import { getStore } from '@netlify/blobs';

export default async () => {
  const st = getStore({ name: 'keoqua-relay', consistency: 'strong' });
  const { blobs } = await st.list();
  for (const { key } of blobs) {
    const m = await st.getMetadata(key);
    if (!m || !(Date.now() - m.metadata.t < 10 * 60e3)) await st.delete(key);
  }
};

export const config = { schedule: '@hourly' };

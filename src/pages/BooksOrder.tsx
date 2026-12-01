import Layout from '@/components/layout/Layout';
import BooksTabs from '@/components/books/BooksTabs';
import BookOrderPanel from '@/components/books/BookOrderPanel';

/** «إدارة الكتب» ← «ترتيب الكتب»: one number per book that orders the books everywhere they are listed. */
export default function BooksOrder() {
  return (
    <Layout>
      <div className="fade-in" dir="rtl">
        <div className="mb-4">
          <h1 className="section-title">ترتيب الكتب</h1>
          <p className="section-subtitle">رقم لكل كتاب بيحدد مكانه في الموقع والتصنيفات والسلاسل والأقسام</p>
        </div>
        <BooksTabs />
        <BookOrderPanel />
      </div>
    </Layout>
  );
}

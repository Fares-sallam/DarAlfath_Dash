import { NavLink } from 'react-router-dom';

const TABS = [
  { to: '/books', label: 'قائمة الكتب', testId: 'books-tab-list' },
  { to: '/books/order', label: 'ترتيب الكتب', testId: 'books-tab-order' },
] as const;

/** The two parts of «إدارة الكتب»: the list of books and their shop-wide order. */
export default function BooksTabs() {
  return (
    <nav className="inline-flex gap-1 p-1 bg-gray-100 rounded-xl mb-5" aria-label="أقسام إدارة الكتب" data-testid="books-tabs">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end
          data-testid={tab.testId}
          className={({ isActive }) =>
            `px-4 py-1.5 rounded-lg text-sm font-semibold transition-colors ${isActive ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600 hover:text-gray-800'}`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}

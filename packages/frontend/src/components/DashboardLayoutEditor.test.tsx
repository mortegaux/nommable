import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DashboardLayoutEditor } from './DashboardLayoutEditor';

const { updatePreferences, toastSuccess, toastError, onClose, onSave } = vi.hoisted(() => ({
  updatePreferences: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  onClose: vi.fn(),
  onSave: vi.fn(),
}));

vi.mock('@/services/api', () => ({
  preferencesApi: { updatePreferences },
}));

vi.mock('@/store/toast.store', () => ({
  useToastStore: () => ({ success: toastSuccess, error: toastError }),
}));

const dataTransferMock = () => ({
  setData: vi.fn(),
  getData: vi.fn(),
  effectAllowed: '',
  dropEffect: '',
});

const rowOrder = () =>
  screen.getAllByRole('checkbox').map((cb) => cb.getAttribute('aria-label'));

const renderEditor = (currentLayout: string[]) =>
  render(
    <DashboardLayoutEditor
      isOpen
      onClose={onClose}
      currentLayout={currentLayout}
      onSave={onSave}
    />
  );

describe('DashboardLayoutEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updatePreferences.mockResolvedValue({});
  });

  it('renders nothing when closed', () => {
    render(
      <DashboardLayoutEditor
        isOpen={false}
        onClose={onClose}
        currentLayout={[]}
        onSave={onSave}
      />
    );
    expect(screen.queryByText('Customize Dashboard')).toBeNull();
  });

  it('renders sections in the saved order with hidden sections appended', () => {
    renderEditor(['prep', 'tonight']);
    const order = rowOrder();
    expect(order[0]).toBe('Show Prep Due on dashboard');
    expect(order[1]).toBe("Show Tonight's Plan on dashboard");
    // Sections that were hidden come after, in default order.
    expect(order[2]).toBe('Show Expiring Soon on dashboard');
    expect(order).toHaveLength(6);
  });

  it('reorders sections with the move buttons and persists the new order', async () => {
    renderEditor(['tonight', 'expiring']);
    expect(rowOrder()[0]).toBe("Show Tonight's Plan on dashboard");

    fireEvent.click(screen.getByLabelText("Move Tonight's Plan down"));
    expect(rowOrder()[0]).toBe('Show Expiring Soon on dashboard');
    expect(rowOrder()[1]).toBe("Show Tonight's Plan on dashboard");

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(updatePreferences).toHaveBeenCalledTimes(1));
    // Only the two previously-visible sections remain, in the new order.
    expect(updatePreferences).toHaveBeenCalledWith({
      dashboardLayout: ['expiring', 'tonight'],
    });
    expect(onSave).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith('Dashboard layout saved');
  });

  it('reorders sections by dragging one onto another', async () => {
    renderEditor(['tonight', 'expiring']);
    const checkboxes = screen.getAllByRole('checkbox');
    const rows = checkboxes.map((cb) => cb.closest('[draggable]'));
    const dt = dataTransferMock();

    fireEvent.dragStart(rows[0]!, { dataTransfer: dt });
    fireEvent.dragOver(rows[1]!, { dataTransfer: dt });
    fireEvent.drop(rows[1]!, { dataTransfer: dt });
    fireEvent.dragEnd(rows[0]!, { dataTransfer: dt });

    expect(rowOrder()[0]).toBe('Show Expiring Soon on dashboard');
    expect(rowOrder()[1]).toBe("Show Tonight's Plan on dashboard");
  });

  it('excludes unchecked sections from the saved layout', async () => {
    renderEditor(['tonight', 'expiring']);
    fireEvent.click(screen.getByLabelText("Show Expiring Soon on dashboard"));

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(updatePreferences).toHaveBeenCalledTimes(1));
    // Expiring was unchecked, so only the still-visible section is saved.
    expect(updatePreferences).toHaveBeenCalledWith({
      dashboardLayout: ['tonight'],
    });
    expect(toastError).not.toHaveBeenCalled();
  });

  it('shows an error toast when saving fails', async () => {
    updatePreferences.mockRejectedValue(new Error('boom'));
    renderEditor([]);
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Failed to save layout'));
    expect(onSave).not.toHaveBeenCalled();
  });
});

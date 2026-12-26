#pragma once

#include <windows.h>
#include <oleacc.h>
#include <uiautomation.h>
#include <wrl/client.h>

// Finds where text is being typed, in physical screen pixels. It only ever reads
// positions: no text, key or window title leaves this file.
class CaretLocator {
public:
    // Must be created and used on one thread, after COM is initialized there.
    CaretLocator() {
        if (FAILED(CoCreateInstance(__uuidof(CUIAutomation8), nullptr, CLSCTX_INPROC_SERVER,
                IID_PPV_ARGS(&automation_)))) return;
        automation_->put_AutoSetFocus(FALSE);
        // A busy app must not hold up later requests.
        automation_->put_ConnectionTimeout(500);
        automation_->put_TransactionTimeout(500);
    }

    // Returns the method that worked, or nullptr when no trustworthy position exists.
    const char* locate(RECT& rect) {
        const HWND foreground = GetForegroundWindow();
        if (!foreground) return nullptr;
        RECT window{};
        if (!GetWindowRect(foreground, &window)) return nullptr;
        // Popups such as address bar suggestions may stick out of their window.
        InflateRect(&window, 32, 32);

        GUITHREADINFO info{};
        info.cbSize = sizeof(info);
        const bool hasInfo =
            GetGUIThreadInfo(GetWindowThreadProcessId(foreground, nullptr), &info) != FALSE;
        if (hasInfo && systemCaret(info, rect) && isTextCaret(rect, window)) return "caret";
        const HWND focused = hasInfo && info.hwndFocus ? info.hwndFocus : foreground;
        if (accessibleCaret(focused, rect) && isTextCaret(rect, window)) return "accessible";
        if (!automation_) return nullptr;

        Microsoft::WRL::ComPtr<IUIAutomationElement> element;
        if (FAILED(automation_->GetFocusedElement(&element)) || !element) return nullptr;
        if (automationCaret(element.Get(), rect) && isTextCaret(rect, window)) return "automation";
        if (textField(element.Get(), window, rect)) return "field";
        return nullptr;
    }

private:
    Microsoft::WRL::ComPtr<IUIAutomation2> automation_;

    // Some apps park an invisible 1x1 caret in a corner. A real one is a line tall.
    static bool isTextCaret(const RECT& rect, const RECT& window) {
        const LONG height = rect.bottom - rect.top;
        const POINT center{(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2};
        return height >= 6 && height <= 400 && PtInRect(&window, center);
    }

    static bool systemCaret(const GUITHREADINFO& info, RECT& rect) {
        if (!info.hwndCaret) return false;
        POINT corners[2] = {{info.rcCaret.left, info.rcCaret.top},
            {info.rcCaret.right, info.rcCaret.bottom}};
        if (!ClientToScreen(info.hwndCaret, &corners[0]) ||
            !ClientToScreen(info.hwndCaret, &corners[1])) return false;
        rect = {corners[0].x, corners[0].y, corners[1].x, corners[1].y};
        return true;
    }

    static bool accessibleCaret(HWND window, RECT& rect) {
        Microsoft::WRL::ComPtr<IAccessible> caret;
        if (FAILED(AccessibleObjectFromWindow(window, static_cast<DWORD>(OBJID_CARET),
                IID_PPV_ARGS(&caret))) || !caret) return false;
        VARIANT self{};
        self.vt = VT_I4;
        self.lVal = CHILDID_SELF;
        long x = 0, y = 0, width = 0, height = 0;
        if (caret->accLocation(&x, &y, &width, &height, self) != S_OK) return false;
        rect = {x, y, x + width, y + height};
        return true;
    }

    static bool firstRectangle(IUIAutomationTextRange* range, RECT& rect) {
        SAFEARRAY* values = nullptr;
        if (FAILED(range->GetBoundingRectangles(&values)) || !values) return false;
        double* numbers = nullptr;
        LONG upper = -1;
        bool found = false;
        if (SUCCEEDED(SafeArrayGetUBound(values, 1, &upper)) && upper >= 3 &&
            SUCCEEDED(SafeArrayAccessData(values, reinterpret_cast<void**>(&numbers)))) {
            // Each rectangle is left, top, width, height.
            rect = {static_cast<LONG>(numbers[0]), static_cast<LONG>(numbers[1]),
                static_cast<LONG>(numbers[0] + numbers[2]),
                static_cast<LONG>(numbers[1] + numbers[3])};
            found = true;
            SafeArrayUnaccessData(values);
        }
        SafeArrayDestroy(values);
        return found;
    }

    static bool rangeRectangle(IUIAutomationTextRange* range, RECT& rect) {
        if (firstRectangle(range, rect)) return true;
        // An empty range has no area. Measure the neighboring character instead,
        // looking back when the caret is behind the last one.
        int moved = 0;
        if (SUCCEEDED(range->MoveEndpointByUnit(TextPatternRangeEndpoint_Start,
                TextUnit_Character, -1, &moved)) && moved != 0 && firstRectangle(range, rect)) {
            rect.left = rect.right;
            return true;
        }
        return SUCCEEDED(range->ExpandToEnclosingUnit(TextUnit_Character)) &&
            firstRectangle(range, rect);
    }

    static bool automationCaret(IUIAutomationElement* element, RECT& rect) {
        Microsoft::WRL::ComPtr<IUIAutomationTextRange> range;
        Microsoft::WRL::ComPtr<IUIAutomationTextPattern2> modern;
        if (SUCCEEDED(element->GetCurrentPatternAs(UIA_TextPattern2Id, IID_PPV_ARGS(&modern))) &&
            modern) {
            BOOL active = FALSE;
            if (SUCCEEDED(modern->GetCaretRange(&active, &range)) && range &&
                rangeRectangle(range.Get(), rect)) return true;
        }
        Microsoft::WRL::ComPtr<IUIAutomationTextPattern> classic;
        if (FAILED(element->GetCurrentPatternAs(UIA_TextPatternId, IID_PPV_ARGS(&classic))) ||
            !classic) return false;
        Microsoft::WRL::ComPtr<IUIAutomationTextRangeArray> selection;
        int count = 0;
        if (FAILED(classic->GetSelection(&selection)) || !selection ||
            FAILED(selection->get_Length(&count)) || count < 1) return false;
        range.Reset();
        return SUCCEEDED(selection->GetElement(0, &range)) && range &&
            rangeRectangle(range.Get(), rect);
    }

    // The middle of a one-line field is close enough. The middle of a whole
    // document is not, so large areas are refused instead of guessed.
    static bool textField(IUIAutomationElement* element, const RECT& window, RECT& rect) {
        CONTROLTYPEID type = 0;
        if (FAILED(element->get_CurrentControlType(&type)) ||
            (type != UIA_EditControlTypeId && type != UIA_ComboBoxControlTypeId)) return false;
        if (FAILED(element->get_CurrentBoundingRectangle(&rect))) return false;
        const LONG width = rect.right - rect.left;
        const LONG height = rect.bottom - rect.top;
        const POINT center{(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2};
        return width > 0 && height > 0 && height <= (window.bottom - window.top) / 3 &&
            PtInRect(&window, center);
    }
};

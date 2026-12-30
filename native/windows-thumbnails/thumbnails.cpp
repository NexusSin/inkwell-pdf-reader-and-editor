// Inkwell PDF thumbnail handler for File Explorer: draws the first page of a PDF as its icon.
//
// An in-process COM server (IThumbnailProvider + IInitializeWithStream) that build/installer.nsh registers on the
// "PDF Document" ProgID. Explorer loads it in its isolated COM Surrogate process, hands it the file as a stream and
// asks for a bitmap no larger than cx x cx. The page is drawn by Windows' own PDF renderer (Windows.Data.Pdf), so the
// DLL carries no PDF code of its own.
//
// The file is untrusted, so the work is kept at arm's length: the bytes are copied (up to a limit) on Explorer's
// thread, then parsed and drawn on a worker thread of our own (a multithreaded apartment, where blocking on the
// WinRT calls is allowed), and Explorer's thread waits for it only so long. A worker that runs late finishes on its
// own and frees what it used; it holds a reference to this DLL so the surrogate cannot unload the code under it.
// No exception leaves the DLL.
#include <windows.h>
#include <unknwn.h>   // before the C++/WinRT headers, so they support classic COM interfaces
#include <propsys.h>  // IInitializeWithStream
#include <thumbcache.h>

#include <winrt/base.h>
#include <winrt/Windows.Data.Pdf.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Storage.Streams.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <vector>

namespace {

using namespace winrt::Windows::Data::Pdf;
using namespace winrt::Windows::Graphics::Imaging;
using namespace winrt::Windows::Storage::Streams;

// {47477C1F-91E6-4AA7-88A2-EC6FBAC86CAC}; the same CLSID is in build/installer.nsh.
constexpr GUID kClsid = { 0x47477c1f, 0x91e6, 0x4aa7, { 0x88, 0xa2, 0xec, 0x6f, 0xba, 0xc8, 0x6c, 0xac } };

constexpr uint64_t kMaxFileBytes = 256ull * 1024 * 1024;   // larger files get the plain icon
constexpr UINT kMaxEdge = 2048;                           // Explorer asks for 256 at most today
constexpr DWORD kTimeoutMs = 15000;
constexpr int kMaxLate = 4;   // workers Explorer stopped waiting for that still run; beyond this, give up at once

HMODULE g_module = nullptr;
std::atomic<int> g_workers{ 0 };   // every running worker
std::atomic<int> g_late{ 0 };      // those whose caller gave up

// What a worker needs and leaves behind. Shared by Explorer's thread and the worker, so whichever finishes last
// frees it.
struct RenderJob {
  std::vector<uint8_t> pdf;
  UINT edge = 0;
  HANDLE done = nullptr;
  bool ok = false;
  std::atomic<bool> abandoned{ false };   // set by Explorer's thread when it stops waiting
  uint32_t width = 0, height = 0;
  std::vector<uint8_t> bgra;   // top-down rows; the page is opaque (drawn on white)

  RenderJob() : done(CreateEventW(nullptr, TRUE, FALSE, nullptr)) {}
  ~RenderJob() { if (done) CloseHandle(done); }
  RenderJob(const RenderJob&) = delete;
  RenderJob& operator=(const RenderJob&) = delete;
};

void RenderFirstPage(RenderJob& job) {
  InMemoryRandomAccessStream input;
  {
    DataWriter writer(input);
    writer.WriteBytes(winrt::array_view<const uint8_t>(job.pdf.data(), static_cast<uint32_t>(job.pdf.size())));
    writer.StoreAsync().get();
    writer.DetachStream();
  }
  std::vector<uint8_t>().swap(job.pdf);   // the stream has its own copy; a large file is not held twice
  input.Seek(0);
  // A password-protected or damaged file throws here, and gets the plain icon.
  PdfDocument doc = PdfDocument::LoadFromStreamAsync(input).get();
  if (doc.PageCount() == 0) return;
  PdfPage page = doc.GetPage(0);
  const auto size = page.Size();   // in DIPs, after the page's own rotation
  if (!(size.Width > 0 && size.Height > 0)) return;
  const double scale = job.edge / std::max<double>(size.Width, size.Height);
  PdfPageRenderOptions options;
  options.DestinationWidth(std::clamp<uint32_t>(static_cast<uint32_t>(std::lround(size.Width * scale)), 1, job.edge));
  options.DestinationHeight(std::clamp<uint32_t>(static_cast<uint32_t>(std::lround(size.Height * scale)), 1, job.edge));
  InMemoryRandomAccessStream png;   // the renderer writes PNG, on a white page
  page.RenderToStreamAsync(png, options).get();
  page.Close();
  png.Seek(0);
  BitmapDecoder decoder = BitmapDecoder::CreateAsync(png).get();
  PixelDataProvider pixels = decoder.GetPixelDataAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Straight,
      BitmapTransform(), ExifOrientationMode::IgnoreExifOrientation, ColorManagementMode::DoNotColorManage).get();
  const uint32_t w = decoder.PixelWidth(), h = decoder.PixelHeight();
  winrt::com_array<uint8_t> data = pixels.DetachPixelData();
  if (w == 0 || h == 0 || w > kMaxEdge || h > kMaxEdge || data.size() != static_cast<size_t>(w) * h * 4) return;
  job.bgra.assign(data.begin(), data.end());
  // Opaque whatever the decoder says: a transparent pixel would show as a hole in Explorer's tile.
  for (size_t i = 3; i < job.bgra.size(); i += 4) job.bgra[i] = 0xFF;
  job.width = w;
  job.height = h;
  job.ok = true;
}

DWORD WINAPI RenderThread(void* param) {
  {
    std::unique_ptr<std::shared_ptr<RenderJob>> holder(static_cast<std::shared_ptr<RenderJob>*>(param));
    RenderJob& job = **holder;
    try {
      winrt::init_apartment(winrt::apartment_type::multi_threaded);
      try { RenderFirstPage(job); } catch (...) { job.ok = false; }
      winrt::uninit_apartment();
    } catch (...) {
      job.ok = false;
    }
    SetEvent(job.done);
    // Exactly one side clears the flag, so a late worker is counted down once.
    if (job.abandoned.exchange(false)) g_late.fetch_sub(1);
  }   // the job is freed here if Explorer's thread stopped waiting
  g_workers.fetch_sub(1);
  FreeLibraryAndExitThread(g_module, 0);   // drops the reference taken in GetThumbnail, after the last of our code
}

// Reads the whole stream, from the start, or fails if it is larger than kMaxFileBytes.
HRESULT ReadAll(IStream* stream, std::vector<uint8_t>& out) {
  STATSTG stat{};
  if (SUCCEEDED(stream->Stat(&stat, STATFLAG_NONAME))) {
    if (stat.cbSize.QuadPart > kMaxFileBytes) return E_FAIL;
    out.reserve(static_cast<size_t>(stat.cbSize.QuadPart));
  }
  LARGE_INTEGER start{};
  stream->Seek(start, STREAM_SEEK_SET, nullptr);   // a stream that cannot seek is read from where it is
  uint8_t chunk[64 * 1024];
  for (;;) {
    ULONG read = 0;
    const HRESULT hr = stream->Read(chunk, static_cast<ULONG>(sizeof chunk), &read);
    if (FAILED(hr)) return hr;
    if (read > sizeof chunk) return E_FAIL;
    if (out.size() + read > kMaxFileBytes) return E_FAIL;
    out.insert(out.end(), chunk, chunk + read);
    if (read == 0 || hr == S_FALSE) break;
  }
  return S_OK;
}

// A PDF starts with "%PDF-" within its first kilobyte; anything else is not worth a thread.
bool LooksLikePdf(const std::vector<uint8_t>& bytes) {
  static constexpr char kMagic[] = "%PDF-";
  const size_t n = std::min<size_t>(bytes.size(), 1024);
  if (n < sizeof kMagic - 1) return false;
  for (size_t i = 0; i + sizeof kMagic - 1 <= n; ++i) {
    if (std::memcmp(bytes.data() + i, kMagic, sizeof kMagic - 1) == 0) return true;
  }
  return false;
}

struct ThumbnailProvider : winrt::implements<ThumbnailProvider, IThumbnailProvider, IInitializeWithStream, winrt::non_agile> {
  winrt::com_ptr<IStream> stream;

  HRESULT __stdcall Initialize(IStream* s, DWORD) noexcept final {
    if (!s) return E_INVALIDARG;
    if (stream) return HRESULT_FROM_WIN32(ERROR_ALREADY_INITIALIZED);
    stream.copy_from(s);
    return S_OK;
  }

  HRESULT __stdcall GetThumbnail(UINT cx, HBITMAP* bitmap, WTS_ALPHATYPE* alpha) noexcept final {
    if (!bitmap || !alpha) return E_POINTER;
    *bitmap = nullptr;
    *alpha = WTSAT_UNKNOWN;
    if (!stream || cx == 0) return E_UNEXPECTED;
    try {
      auto job = std::make_shared<RenderJob>();
      if (!job->done) return E_OUTOFMEMORY;
      job->edge = std::min(cx, kMaxEdge);
      if (FAILED(ReadAll(stream.get(), job->pdf)) || !LooksLikePdf(job->pdf)) return E_FAIL;

      if (g_late.load() >= kMaxLate) return E_FAIL;
      auto param = std::make_unique<std::shared_ptr<RenderJob>>(job);   // before anything that must be undone
      HMODULE self = nullptr;   // a reference to this DLL for the worker; it gives it back as it exits
      if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, reinterpret_cast<LPCWSTR>(&RenderThread), &self)) {
        return E_FAIL;
      }
      g_workers.fetch_add(1);
      HANDLE thread = CreateThread(nullptr, 0, RenderThread, param.get(), 0, nullptr);
      if (!thread) {
        FreeLibrary(self);
        g_workers.fetch_sub(1);
        return E_FAIL;
      }
      param.release();   // the worker owns it now
      CloseHandle(thread);

      if (WaitForSingleObject(job->done, kTimeoutMs) != WAIT_OBJECT_0) {
        g_late.fetch_add(1);
        job->abandoned.store(true);
        // The worker may have finished in between; then it saw no flag, and this side counts it down.
        if (WaitForSingleObject(job->done, 0) == WAIT_OBJECT_0 && job->abandoned.exchange(false)) g_late.fetch_sub(1);
        return E_FAIL;
      }
      if (!job->ok) return E_FAIL;

      BITMAPINFO info{};
      info.bmiHeader.biSize = sizeof info.bmiHeader;
      info.bmiHeader.biWidth = static_cast<LONG>(job->width);
      info.bmiHeader.biHeight = -static_cast<LONG>(job->height);   // top-down, like the decoder's rows
      info.bmiHeader.biPlanes = 1;
      info.bmiHeader.biBitCount = 32;
      info.bmiHeader.biCompression = BI_RGB;
      void* bits = nullptr;
      HBITMAP made = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
      if (!made || !bits) {
        if (made) DeleteObject(made);
        return E_OUTOFMEMORY;
      }
      std::memcpy(bits, job->bgra.data(), job->bgra.size());
      *bitmap = made;
      *alpha = WTSAT_ARGB;
      return S_OK;
    } catch (...) {
      return winrt::to_hresult();
    }
  }
};

struct Factory : winrt::implements<Factory, IClassFactory, winrt::non_agile> {
  HRESULT __stdcall CreateInstance(IUnknown* outer, REFIID iid, void** result) noexcept final {
    if (!result) return E_POINTER;
    *result = nullptr;
    if (outer) return CLASS_E_NOAGGREGATION;
    try {
      return winrt::make<ThumbnailProvider>()->QueryInterface(iid, result);
    } catch (...) {
      return winrt::to_hresult();
    }
  }

  HRESULT __stdcall LockServer(BOOL) noexcept final { return S_OK; }
};

}  // namespace

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, void*) {
  if (reason == DLL_PROCESS_ATTACH) g_module = instance;   // no DisableThreadLibraryCalls: the static CRT wants them
  return TRUE;
}

STDAPI DllGetClassObject(REFCLSID clsid, REFIID iid, void** result) {
  if (!result) return E_POINTER;
  *result = nullptr;
  if (clsid != kClsid) return CLASS_E_CLASSNOTAVAILABLE;
  try {
    return winrt::make<Factory>()->QueryInterface(iid, result);
  } catch (...) {
    return winrt::to_hresult();
  }
}

STDAPI DllCanUnloadNow() {
  // Workers use the cached WinRT factories, so the cache is only cleared when none is running.
  if (winrt::get_module_lock() || g_workers.load() > 0) return S_FALSE;
  winrt::clear_factory_cache();
  return S_OK;
}

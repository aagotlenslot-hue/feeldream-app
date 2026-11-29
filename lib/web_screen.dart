import 'dart:async';
import 'dart:io' show HttpClient, Platform;

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

import 'config.dart';

/// Layar utama: menampilkan web FeelDream (index.html dari backend) di dalam
/// aplikasi Flutter. Frontend memanggil API dengan path relatif, jadi harus
/// dimuat dari server yang sama — bukan dari file lokal.
class WebScreen extends StatefulWidget {
  const WebScreen({super.key});

  @override
  State<WebScreen> createState() => _WebScreenState();
}

class _WebScreenState extends State<WebScreen> {
  static const MethodChannel _nativeChannel =
      MethodChannel('com.feeldream.feeldream_app/native');

  late final WebViewController _controller;
  int _progress = 0;
  bool _isChecking = true;
  bool _hasLoadedOnce = false;
  String? _error;
  Timer? _autoRetry;
  Timer? _loadTimeout;
  int _retryIn = 0;

  String _activeBaseUrl = kBaseUrl;
  String? _pendingDeepSlug;

  @override
  void initState() {
    super.initState();

    if (Platform.isAndroid) {
      _nativeChannel.setMethodCallHandler(_handleNativeCall);
    }

    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xFF07060A))
      ..setNavigationDelegate(
        NavigationDelegate(
          onProgress: (p) {
            if (mounted) setState(() => _progress = p);
          },
          onPageStarted: (_) => _startLoadWatchdog(),
          onPageFinished: (_) {
            _loadTimeout?.cancel();
            _stopAutoRetry();
            if (mounted) {
              setState(() {
                _isChecking = false;
                _hasLoadedOnce = true;
                _error = null;
              });
            }
          },
          onWebResourceError: (e) {
            if (e.isForMainFrame ?? false) {
              _loadTimeout?.cancel();
              if (mounted) {
                setState(() {
                  _isChecking = false;
                  _error = e.description;
                });
              }
              _startAutoRetry();
            }
          },
          onNavigationRequest: _handleNavigation,
        ),
      );

    final platform = _controller.platform;
    if (platform is AndroidWebViewController) {
      platform.setOnShowFileSelector(_pickFiles);
    }

    _initAndConnect();
  }

  @override
  void dispose() {
    _autoRetry?.cancel();
    _loadTimeout?.cancel();
    super.dispose();
  }

  Future<void> _initAndConnect() async {
    if (Platform.isAndroid) {
      try {
        final savedUrl =
            await _nativeChannel.invokeMethod<String>('getSavedServerUrl');
        if (savedUrl != null && savedUrl.trim().isNotEmpty) {
          _activeBaseUrl = _normalizeBaseUrl(savedUrl);
        }
      } catch (_) {}

      try {
        final deepLink =
            await _nativeChannel.invokeMethod<String>('getInitialLink');
        if (deepLink != null && deepLink.isNotEmpty) {
          final uri = Uri.tryParse(deepLink);
          final slug = uri != null ? _extractHtmlSlug(uri) : '';
          if (slug.isNotEmpty) _pendingDeepSlug = slug;
        }
      } catch (_) {}
    }

    await _connectNow();
  }

  String _normalizeBaseUrl(String raw) {
    var v = raw.trim().replaceAll(RegExp(r'/+$'), '');
    if (v.isEmpty) return kBaseUrl;
    if (!v.startsWith('http://') && !v.startsWith('https://')) {
      v = 'http://$v';
    }
    return v;
  }

  String get _targetUrl {
    if (_pendingDeepSlug != null && _pendingDeepSlug!.isNotEmpty) {
      return '$_activeBaseUrl/?open=${Uri.encodeComponent(_pendingDeepSlug!)}';
    }
    return _activeBaseUrl;
  }

  /// Cek cepat sebelum memuat WebView agar HP asli tidak terjebak layar hitam
  /// menunggu TCP timeout berpuluh detik jika IP/server tidak terjangkau.
  Future<void> _connectNow() async {
    _stopAutoRetry();
    _loadTimeout?.cancel();
    if (mounted) {
      setState(() {
        _isChecking = true;
        _error = null;
      });
    }

    final reachable = await _canReachServer();
    if (!mounted) return;

    if (!reachable) {
      setState(() {
        _isChecking = false;
        _error = _buildUnreachableMessage();
      });
      _startAutoRetry();
      return;
    }

    _startLoadWatchdog();
    await _controller.loadRequest(Uri.parse(_targetUrl));
  }

  String _buildUnreachableMessage() {
    final uri = Uri.tryParse(_activeBaseUrl);
    final host = uri?.host ?? '';
    if (host == '10.0.2.2' || host == 'localhost' || host == '127.0.0.1') {
      return 'Alamat "$host" hanya jalan di emulator/laptop.\n'
          'Di HP asli, jalankan lewat run_ke_hp.bat atau isi alamat server '
          'di bawah (misal http://IP-LAPTOP:3000 atau URL HTTPS online).';
    }
    if (host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('172.')) {
      return 'Server lokal ($_activeBaseUrl) tidak terjangkau.\n'
          'Server di laptop hanya bisa dijangkau kalau HP & laptop berada di '
          'Wi-Fi yang sama — paket data seluler TIDAK bisa membuka IP lokal.\n'
          'Untuk bisa dipakai di mana saja dengan internet sendiri, deploy '
          'backend online (lihat CARA_ONLINE.md) lalu ganti alamat server di '
          'bawah dengan URL hosting (misal https://feeldream-backend.onrender.com).';
    }
    return 'Tidak dapat terhubung ke $_activeBaseUrl.\n'
        'Periksa koneksi internet Anda atau pastikan server sedang aktif.';
  }

  void _startLoadWatchdog() {
    _loadTimeout?.cancel();
    _loadTimeout = Timer(const Duration(seconds: 12), () {
      if (!mounted) return;
      if (!_hasLoadedOnce && _error == null) {
        setState(() {
          _isChecking = false;
          _error = _buildUnreachableMessage();
        });
        _startAutoRetry();
      }
    });
  }

  Future<void> _saveAndReconnect(String newUrl) async {
    final normalized = _normalizeBaseUrl(newUrl);
    final parsed = Uri.tryParse(normalized);
    if (parsed == null || !parsed.hasScheme || parsed.host.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
                'Format alamat tidak valid. Contoh: http://10.228.22.62:3000'),
          ),
        );
      }
      return;
    }

    _activeBaseUrl = normalized;
    _hasLoadedOnce = false;
    if (Platform.isAndroid) {
      try {
        await _nativeChannel.invokeMethod(
          'setSavedServerUrl',
          {'url': normalized},
        );
      } catch (_) {}
    }
    await _connectNow();
  }

  Future<void> _resetServerUrl() async {
    _activeBaseUrl = kBaseUrl;
    _hasLoadedOnce = false;
    if (Platform.isAndroid) {
      try {
        await _nativeChannel.invokeMethod('setSavedServerUrl', {'url': ''});
      } catch (_) {}
    }
    await _connectNow();
  }

  Future<void> _handleNativeCall(MethodCall call) async {
    if (call.method == 'onDeepLink') {
      final link = call.arguments as String?;
      if (link == null || link.isEmpty) return;
      final uri = Uri.tryParse(link);
      final slug = uri != null ? _extractHtmlSlug(uri) : '';
      if (slug.isNotEmpty) {
        _openSharedSlug(slug);
      }
    }
  }

  String _extractHtmlSlug(Uri uri) {
    final host = uri.host.trim();
    final path = uri.path.replaceAll(RegExp(r'^/+|/+$'), '').trim();
    final raw = host.isNotEmpty ? host : path;
    return raw.replaceAll(RegExp(r'\.html?$', caseSensitive: false), '').trim();
  }

  void _openSharedSlug(String slug) {
    _pendingDeepSlug = slug;
    if (mounted) {
      setState(() {
        _error = null;
        _isChecking = true;
      });
    }
    _startLoadWatchdog();
    _controller.loadRequest(Uri.parse(_targetUrl));
  }

  // ================= AUTO-RETRY "MODE ONLINE" =================
  void _startAutoRetry() {
    _autoRetry?.cancel();
    if (!mounted) return;
    setState(() => _retryIn = 10);
    _autoRetry = Timer.periodic(const Duration(seconds: 1), (t) async {
      if (!mounted) return t.cancel();
      if (_retryIn > 1) {
        setState(() => _retryIn--);
        return;
      }
      t.cancel();
      if (await _canReachServer()) {
        if (!mounted) return;
        setState(() {
          _error = null;
          _isChecking = true;
        });
        _startLoadWatchdog();
        await _controller.loadRequest(Uri.parse(_targetUrl));
      } else {
        _startAutoRetry();
      }
    });
  }

  void _stopAutoRetry() {
    _autoRetry?.cancel();
    if (_retryIn != 0 && mounted) setState(() => _retryIn = 0);
  }

  /// Cek cepat apakah server terjangkau (timeout 4 detik).
  Future<bool> _canReachServer() async {
    try {
      final client = HttpClient()
        ..connectionTimeout = const Duration(seconds: 4);
      final req = await client
          .getUrl(Uri.parse('$_activeBaseUrl/health'))
          .then((r) => r..followRedirects = true);
      final resp = await req.close().timeout(const Duration(seconds: 4));
      await resp.drain();
      client.close();
      return resp.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  /// Link ke luar (WhatsApp, DANA, skema aplikasi lain) dibuka di aplikasi
  /// aslinya; link ke server sendiri & skema html:// tetap di dalam WebView.
  Future<NavigationDecision> _handleNavigation(NavigationRequest req) async {
    final uri = Uri.tryParse(req.url);
    if (uri == null) return NavigationDecision.prevent;

    if (uri.scheme.toLowerCase() == 'html') {
      final slug = _extractHtmlSlug(uri);
      if (slug.isNotEmpty) {
        _openSharedSlug(slug);
      }
      return NavigationDecision.prevent;
    }

    final base = Uri.parse(_activeBaseUrl);
    final sameHost = (uri.scheme == 'http' || uri.scheme == 'https') &&
        uri.host == base.host &&
        uri.port == base.port;

    if (sameHost ||
        uri.scheme == 'about' ||
        uri.scheme == 'data' ||
        uri.scheme == 'blob') {
      return NavigationDecision.navigate;
    }

    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Tidak bisa membuka tautan ini di perangkat.')),
        );
      }
    }
    return NavigationDecision.prevent;
  }

  Future<List<String>> _pickFiles(FileSelectorParams params) async {
    final accepts = params.acceptTypes.whereType<String>().toList();
    final all = accepts.join(',').toLowerCase();

    final isImageOnly = all.contains('image') &&
        !all.contains('.html') &&
        !all.contains('.htm') &&
        !all.contains('text/html');

    if (!isImageOnly && Platform.isAndroid) {
      try {
        final fileUri =
            await _nativeChannel.invokeMethod<String>('pickHtmlDocument');
        if (fileUri != null && fileUri.isNotEmpty) {
          return [fileUri];
        }
        return [];
      } catch (_) {
        // Fallback ke FilePicker jika gagal
      }
    }

    FileType type = FileType.any;
    List<String>? extensions;
    if (isImageOnly) {
      type = FileType.image;
    } else if (all.contains('.html') ||
        all.contains('.htm') ||
        all.contains('text/html')) {
      type = FileType.custom;
      extensions = ['html', 'htm', 'txt'];
    } else if (all.contains('pdf')) {
      type = FileType.custom;
      extensions = ['pdf'];
    }

    final files = await FilePicker.pickFiles(
      type: type,
      allowedExtensions: extensions,
    );
    if (files.isEmpty) return [];
    return files
        .map((f) => f.path ?? f.name)
        .whereType<String>()
        .map((p) => Uri.file(p).toString())
        .toList();
  }

  Future<void> _onBack(bool didPop, Object? _) async {
    if (didPop) return;
    if (await _controller.canGoBack()) {
      await _controller.goBack();
    } else if (mounted) {
      await SystemNavigator.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final showLoading = (_isChecking || (!_hasLoadedOnce && _progress < 100)) &&
        _error == null;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: _onBack,
      child: Scaffold(
        body: SafeArea(
          child: Stack(
            children: [
              WebViewWidget(controller: _controller),
              if (showLoading)
                _LoadingView(
                  serverUrl: _activeBaseUrl,
                  progress: _progress,
                ),
              if (_progress < 100 && _error == null && _hasLoadedOnce)
                LinearProgressIndicator(
                  value: _progress / 100,
                  minHeight: 2,
                  backgroundColor: Colors.transparent,
                ),
              if (_error != null)
                _ErrorView(
                  message: _error!,
                  currentUrl: _activeBaseUrl,
                  retryIn: _retryIn,
                  onRetry: _connectNow,
                  onSaveServerUrl: _saveAndReconnect,
                  onResetDefault: _resetServerUrl,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _LoadingView extends StatelessWidget {
  const _LoadingView({
    required this.serverUrl,
    required this.progress,
  });

  final String serverUrl;
  final int progress;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: const Color(0xFF07060A),
      padding: const EdgeInsets.all(24),
      alignment: Alignment.center,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.auto_awesome,
            size: 54,
            color: Color(0xFFD9B25C),
          ),
          const SizedBox(height: 16),
          const Text(
            'FeelDream',
            style: TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w700,
              color: Color(0xFFF4E1AB),
            ),
          ),
          const SizedBox(height: 14),
          const SizedBox(
            width: 28,
            height: 28,
            child: CircularProgressIndicator(
              strokeWidth: 2.5,
              color: Color(0xFFD9B25C),
            ),
          ),
          const SizedBox(height: 14),
          Text(
            progress > 0
                ? 'Memuat halaman… ($progress%)'
                : 'Menghubungkan ke server…',
            style: const TextStyle(fontSize: 13, color: Colors.white70),
          ),
          const SizedBox(height: 6),
          Text(
            serverUrl,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 11, color: Colors.white38),
          ),
        ],
      ),
    );
  }
}

class _ErrorView extends StatefulWidget {
  const _ErrorView({
    required this.message,
    required this.currentUrl,
    required this.onRetry,
    required this.onSaveServerUrl,
    required this.onResetDefault,
    this.retryIn = 0,
  });

  final String message;
  final String currentUrl;
  final VoidCallback onRetry;
  final Future<void> Function(String url) onSaveServerUrl;
  final Future<void> Function() onResetDefault;
  final int retryIn;

  @override
  State<_ErrorView> createState() => _ErrorViewState();
}

class _ErrorViewState extends State<_ErrorView> {
  late final TextEditingController _urlCtrl;

  @override
  void initState() {
    super.initState();
    _urlCtrl = TextEditingController(text: widget.currentUrl);
  }

  @override
  void didUpdateWidget(covariant _ErrorView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.currentUrl != widget.currentUrl &&
        _urlCtrl.text == oldWidget.currentUrl) {
      _urlCtrl.text = widget.currentUrl;
    }
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      color: const Color(0xFF07060A),
      padding: const EdgeInsets.all(24),
      alignment: Alignment.center,
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              widget.retryIn > 0 ? Icons.wifi_off : Icons.cloud_off,
              size: 48,
              color: const Color(0xFFD9B25C),
            ),
            const SizedBox(height: 14),
            const Text(
              'Belum bisa terhubung ke server',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
            Text(
              widget.message,
              textAlign: TextAlign.center,
              style: const TextStyle(
                  fontSize: 12.5, color: Colors.white70, height: 1.45),
            ),
            if (widget.retryIn > 0) ...[
              const SizedBox(height: 8),
              Text(
                'Mencoba otomatis lagi dalam ${widget.retryIn} detik…',
                style: const TextStyle(fontSize: 12, color: Colors.amberAccent),
              ),
            ],
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: widget.onRetry,
              icon: const Icon(Icons.refresh),
              label: const Text('Coba sekarang'),
            ),
            const SizedBox(height: 20),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: const Color(0xFF130F1D),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                    color: const Color(0xFFD9B25C).withValues(alpha: 0.35)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'Atur Alamat Server (tanpa rebuild APK)',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFFF4E1AB),
                    ),
                  ),
                  const SizedBox(height: 6),
                  const Text(
                    'IP laptop hanya jalan jika HP satu Wi-Fi dengan laptop. '
                    'Supaya bisa dipakai orang lain dengan internet sendiri, '
                    'isi alamat server ONLINE dari hosting (contoh: '
                    'https://feeldream-backend.onrender.com) — lihat CARA_ONLINE.md.',
                    style: TextStyle(fontSize: 11, color: Colors.white60),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _urlCtrl,
                    keyboardType: TextInputType.url,
                    style: const TextStyle(fontSize: 13),
                    decoration: const InputDecoration(
                      hintText: 'http://10.228.22.62:3000',
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: FilledButton(
                          onPressed: () =>
                              widget.onSaveServerUrl(_urlCtrl.text),
                          child: const Text('Simpan & Hubungkan'),
                        ),
                      ),
                      if (widget.currentUrl != kBaseUrl) ...[
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: widget.onResetDefault,
                          child: const Text('Reset'),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import 'config.dart';
import 'web_screen_stub.dart' if (dart.library.io) 'web_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  if (!kIsWeb) {
    // SystemChrome tidak ada di web — hanya mobile/desktop.
    SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
      statusBarColor: Color(0xFF07060A),
      statusBarIconBrightness: Brightness.light,
      systemNavigationBarColor: Color(0xFF07060A),
      systemNavigationBarIconBrightness: Brightness.light,
    ));
  }
  runApp(const FeelDreamApp());
}

class FeelDreamApp extends StatelessWidget {
  const FeelDreamApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: kAppTitle,
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        scaffoldBackgroundColor: const Color(0xFF07060A),
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFFD9B25C),
          brightness: Brightness.dark,
        ),
        useMaterial3: true,
      ),
      // Di web TIDAK ada WebView: arahkan pengguna ke server FeelDream
      // (default http://localhost:3000 jika BASE_URL tidak diset).
      home: kIsWeb ? const _WebRedirectScreen() : const _MobileHome(),
    );
  }
}

class _MobileHome extends StatelessWidget {
  const _MobileHome();

  @override
  Widget build(BuildContext context) {
    return const WebScreen();
  }
}

/// Layar untuk platform web: menampilkan alamat server FeelDream dan
/// membuka server di tab yang sama atau tab baru.
class _WebRedirectScreen extends StatefulWidget {
  const _WebRedirectScreen();

  @override
  State<_WebRedirectScreen> createState() => _WebRedirectScreenState();
}

class _WebRedirectScreenState extends State<_WebRedirectScreen> {
  late final TextEditingController _urlController;
  String? _statusMsg;

  @override
  void initState() {
    super.initState();
    final target = getDefaultBaseUrl(isWeb: true);
    _urlController = TextEditingController(text: target);
    // Buka otomatis setelah frame pertama agar layar tidak tampak hitam kosong
    WidgetsBinding.instance.addPostFrameCallback((_) => _openServer(target));
  }

  @override
  void dispose() {
    _urlController.dispose();
    super.dispose();
  }

  Future<void> _openServer(String rawUrl) async {
    final normalized = _normalizeUrl(rawUrl);
    final uri = Uri.tryParse(normalized);
    if (uri == null || !uri.hasScheme) {
      if (mounted) {
        setState(() => _statusMsg = 'Alamat server tidak valid.');
      }
      return;
    }
    try {
      final ok = await launchUrl(
        uri,
        mode: LaunchMode.platformDefault,
        webOnlyWindowName: '_self',
      );
      if (!ok && mounted) {
        setState(() => _statusMsg =
            'Gagal membuka otomatis. Pastikan backend FeelDream sudah berjalan lalu klik "Buka Sekarang".');
      }
    } catch (_) {
      if (mounted) {
        setState(() => _statusMsg =
            'Pastikan server backend berjalan (backend/start_server.bat), lalu klik "Buka Sekarang".');
      }
    }
  }

  String _normalizeUrl(String input) {
    final trimmed = input.trim();
    if (trimmed.isEmpty) return getDefaultBaseUrl(isWeb: true);
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed;
    }
    return 'http://$trimmed';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.auto_awesome,
                    size: 56, color: Color(0xFFD9B25C)),
                const SizedBox(height: 16),
                const Text(
                  'Membuka FeelDream…',
                  style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 8),
                const Text(
                  'Pastikan backend Node.js sudah berjalan (backend/start_server.bat).',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white60, fontSize: 13),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: _urlController,
                  decoration: const InputDecoration(
                    labelText: 'Alamat Server Backend',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                if (_statusMsg != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    _statusMsg!,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.amber, fontSize: 12),
                  ),
                ],
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () => _openServer(_urlController.text),
                    icon: const Icon(Icons.open_in_browser),
                    label: const Text('Buka Sekarang'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

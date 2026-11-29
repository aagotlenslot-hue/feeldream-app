import 'package:flutter/material.dart';

/// Stub untuk platform Web (Flutter Web memakai _WebRedirectScreen di main.dart,
/// sehingga tidak pernah mengimpor dart:io atau webview_flutter_android).
class WebScreen extends StatelessWidget {
  const WebScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const SizedBox.shrink();
  }
}

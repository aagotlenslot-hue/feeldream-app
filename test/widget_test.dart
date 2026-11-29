import 'package:flutter_test/flutter_test.dart';

import 'package:feeldream_app/config.dart';

void main() {
  test('kBaseUrl terisi dan valid', () {
    expect(Uri.parse(kBaseUrl).hasScheme, isTrue);
  });
}

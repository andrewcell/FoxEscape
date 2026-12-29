# Third-party notices

These notices apply to the listed dependencies. The FoxEscape project license is undecided.

## Browser bundles

The web client uses [jose](https://github.com/panva/jose) for JWE and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) for setup links. Exact versions are in [package-lock.json](package-lock.json).

```text
The MIT License (MIT)

Copyright (c) 2018 Filip Skokan (jose)
Copyright (c) 2009 Kazuhiko Arase (qrcode-generator)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

QR Code is a registered trademark of DENSO WAVE INCORPORATED.

## Server dependencies

The [Go module manifest](go.mod) lists the server dependencies and their pinned versions. The source distribution contains references to these packages. The build downloads their code separately.

- [GORM](https://gorm.io/) and its database drivers, [pgx](https://github.com/jackc/pgx) and [go-sqlite3](https://github.com/mattn/go-sqlite3) use the MIT license.
- [Go MySQL Driver](https://github.com/go-sql-driver/mysql) uses MPL 2.0. The build uses the upstream source without changes.
- [MinIO Go SDK](https://github.com/minio/minio-go) supplies the S3 signing package under Apache 2.0.
- [Hawk](https://pkg.go.dev/go.mozilla.org/hawk) and the [Go standard library](https://go.dev/LICENSE) include BSD-style licenses.

When distributing a compiled build, review and retain the license and notice files of all included modules and runtime components. The list above highlights the main components.

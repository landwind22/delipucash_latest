require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'DeviceAttestation'
  s.version        = package['version']
  s.summary        = 'Native Play Integrity and Apple App Attest bridge for DelipuCash'
  s.description    = 'Provides hardware-backed device attestation headers for sensitive payout routes.'
  s.license        = 'UNLICENSED'
  s.author         = 'DelipuCash'
  s.homepage       = 'https://delipucash-latest.vercel.app'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/landwind22/delipucash_latest.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'DeviceCheck'
  s.source_files   = '**/*.{h,m,swift}'
end

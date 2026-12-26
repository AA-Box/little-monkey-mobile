Pod::Spec.new do |s|
  s.name             = 'PinnedHttp'
  s.version          = '1.0.0'
  s.summary          = 'HTTPS to a node that is known by the digest of its certificate.'
  s.homepage         = 'https://github.com/AA-Box/little-monkey-mobile'
  s.license          = { :file => '../../../LICENSE' }
  s.author           = 'Little Monkey'
  s.platforms        = { :ios => '15.1' }
  s.source           = { :git => 'https://github.com/AA-Box/little-monkey-mobile.git' }
  s.swift_version    = '5.9'
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end

Pod::Spec.new do |s|
  s.name = 'GauteOfflineStorage'
  s.version = '0.1.0'
  s.summary = 'Backup policy for Gaute offline map downloads'
  s.description = 'Keep downloaded maps persistent while excluding them from device backups.'
  s.license = { :type => 'Proprietary' }
  s.author = 'Gaute'
  s.homepage = 'https://gaute.beer'
  s.source = { :git => 'https://github.com/CyberStefNef/gaute.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
